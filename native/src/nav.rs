//! Multi-level navigation grid baked from the collision boxes. Each grid cell can hold
//! several walkable surfaces (ground, a terrace, a catwalk...). Bots use A* on it,
//! zombies share one Dijkstra flow field toward the player.

use crate::collision::CollisionWorld;
use bevy::prelude::*;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

pub const CELL: f32 = 0.8;
const CLEARANCE: f32 = 1.7;
const AGENT_HALF: f32 = 0.38;
const MAX_STEP: f32 = 0.55;
const MAX_DROP: f32 = 3.2;
/// Nothing walkable sits higher than this (roofs of closed halls, tower tops...).
const MAX_WALK_HEIGHT: f32 = 8.0;

pub struct NavNode {
    pub pos: Vec3,
    pub cx: i32,
    pub cz: i32,
    pub links: Vec<(u32, f32)>,
}

#[derive(Resource, Default)]
pub struct NavGrid {
    pub origin: Vec2,
    pub w: i32,
    pub h: i32,
    pub nodes: Vec<NavNode>,
    cell_nodes: Vec<Vec<u32>>,
    /// Extra traversal cost per node (fire, smoke...), refreshed by gameplay.
    pub danger: Vec<f32>,
}

#[derive(Copy, Clone, PartialEq)]
struct Open {
    f: f32,
    node: u32,
}
impl Eq for Open {}
impl Ord for Open {
    fn cmp(&self, o: &Self) -> Ordering {
        o.f.partial_cmp(&self.f).unwrap_or(Ordering::Equal)
    }
}
impl PartialOrd for Open {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}

impl NavGrid {
    /// `anchors` are points that must be on the main walkable area (spawns).
    pub fn bake(world: &CollisionWorld, half: Vec2, anchors: &[Vec3]) -> Self {
        let origin = -half;
        let w = (half.x * 2.0 / CELL).floor() as i32;
        let h = (half.y * 2.0 / CELL).floor() as i32;
        let mut nodes: Vec<NavNode> = Vec::new();
        let mut cell_nodes = vec![Vec::new(); (w * h) as usize];
        let mut near = Vec::with_capacity(32);

        for cz in 0..h {
            for cx in 0..w {
                let px = origin.x + (cx as f32 + 0.5) * CELL;
                let pz = origin.y + (cz as f32 + 0.5) * CELL;
                world.query_rect(px - AGENT_HALF, pz - AGENT_HALF, px + AGENT_HALF, pz + AGENT_HALF, &mut near);
                let mut cands: Vec<f32> = vec![0.0];
                for &i in &near {
                    let b = &world.boxes[i as usize];
                    if b.overlaps_xz_rect(px - 0.2, pz - 0.2, px + 0.2, pz + 0.2) && b.max.y < MAX_WALK_HEIGHT {
                        cands.push(b.max.y);
                    }
                }
                cands.sort_by(|a, b| a.partial_cmp(b).unwrap());
                cands.dedup_by(|a, b| (*a - *b).abs() < 0.08);
                for s in cands {
                    let blocked = near.iter().any(|&i| {
                        let b = &world.boxes[i as usize];
                        b.overlaps_xz_rect(px - AGENT_HALF, pz - AGENT_HALF, px + AGENT_HALF, pz + AGENT_HALF)
                            && b.min.y < s + CLEARANCE
                            && b.max.y > s + 0.06
                    });
                    if blocked {
                        continue;
                    }
                    // must actually stand on something across most of the footprint
                    if s > 0.0 {
                        let supported = near.iter().any(|&i| {
                            let b = &world.boxes[i as usize];
                            (b.max.y - s).abs() < 0.08 && b.overlaps_xz_rect(px - 0.1, pz - 0.1, px + 0.1, pz + 0.1)
                        });
                        if !supported {
                            continue;
                        }
                    }
                    let id = nodes.len() as u32;
                    nodes.push(NavNode { pos: Vec3::new(px, s, pz), cx, cz, links: Vec::new() });
                    cell_nodes[(cz * w + cx) as usize].push(id);
                }
            }
        }

        // links
        let dirs = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)];
        let mut all_links: Vec<Vec<(u32, f32)>> = vec![Vec::new(); nodes.len()];
        for (id, n) in nodes.iter().enumerate() {
            for (dx, dz) in dirs {
                let nx = n.cx + dx;
                let nz = n.cz + dz;
                if nx < 0 || nz < 0 || nx >= w || nz >= h {
                    continue;
                }
                let diag = dx != 0 && dz != 0;
                for &m in &cell_nodes[(nz * w + nx) as usize] {
                    let o = &nodes[m as usize];
                    let dh = o.pos.y - n.pos.y;
                    let ok = if dh.abs() <= MAX_STEP {
                        true
                    } else {
                        // one-way ledge drop, orthogonal only
                        !diag && dh < 0.0 && -dh <= MAX_DROP
                    };
                    if !ok {
                        continue;
                    }
                    if diag {
                        // no corner cutting: both orthogonal cells need a node at a similar height
                        let has = |cx: i32, cz: i32| {
                            cell_nodes[(cz * w + cx) as usize].iter().any(|&k| (nodes[k as usize].pos.y - n.pos.y).abs() <= MAX_STEP + 0.1)
                        };
                        if !has(n.cx + dx, n.cz) || !has(n.cx, n.cz + dz) {
                            continue;
                        }
                    }
                    let mut cost = if diag { CELL * 1.414 } else { CELL };
                    if dh < -MAX_STEP {
                        cost += 1.5;
                    }
                    all_links[id].push((m, cost));
                }
            }
        }
        for (n, l) in nodes.iter_mut().zip(all_links) {
            n.links = l;
        }
        let count = nodes.len();
        let mut grid = Self { origin, w, h, nodes, cell_nodes, danger: vec![0.0; count] };
        grid.prune_islands(anchors);
        grid
    }

    /// Remove links into tiny disconnected islands (inside closed boxes, roof tops...).
    fn prune_islands(&mut self, anchors: &[Vec3]) {
        let n = self.nodes.len();
        let mut comp = vec![u32::MAX; n];
        let mut sizes = Vec::new();
        for s in 0..n {
            if comp[s] != u32::MAX {
                continue;
            }
            let c = sizes.len() as u32;
            let mut stack = vec![s as u32];
            comp[s] = c;
            let mut size = 0;
            while let Some(k) = stack.pop() {
                size += 1;
                for &(m, _) in &self.nodes[k as usize].links {
                    if comp[m as usize] == u32::MAX {
                        comp[m as usize] = c;
                        stack.push(m);
                    }
                }
            }
            sizes.push(size);
        }
        // the main area is the one most spawn points land on (ties: the biggest)
        let mut votes = vec![0usize; sizes.len()];
        for p in anchors {
            if let Some(k) = self.nearest(*p) {
                votes[comp[k as usize] as usize] += 1;
            }
        }
        let main = (0..sizes.len()).max_by_key(|&c| (votes[c], sizes[c])).map(|c| c as u32).unwrap_or(0);
        for i in 0..n {
            if comp[i] != main {
                self.nodes[i].links.clear();
            }
        }
        // drop links from the main area into removed nodes
        let keep: Vec<bool> = (0..n).map(|i| comp[i] == main).collect();
        for node in &mut self.nodes {
            node.links.retain(|(m, _)| keep[*m as usize]);
        }
        // remove dead nodes from cell lists so lookups never land on them
        for list in &mut self.cell_nodes {
            list.retain(|&k| keep[k as usize]);
        }
    }

    pub fn cell_of(&self, p: Vec3) -> (i32, i32) {
        (((p.x - self.origin.x) / CELL).floor() as i32, ((p.z - self.origin.y) / CELL).floor() as i32)
    }

    /// Closest node to a world position, searching a few cells around it.
    pub fn nearest(&self, p: Vec3) -> Option<u32> {
        let (cx, cz) = self.cell_of(p);
        let mut best: Option<(u32, f32)> = None;
        for r in 0i32..4 {
            for dz in -r..=r {
                for dx in -r..=r {
                    if dx.abs() != r && dz.abs() != r {
                        continue;
                    }
                    let x = cx + dx;
                    let z = cz + dz;
                    if x < 0 || z < 0 || x >= self.w || z >= self.h {
                        continue;
                    }
                    for &k in &self.cell_nodes[(z * self.w + x) as usize] {
                        let n = &self.nodes[k as usize];
                        let dy = n.pos.y - p.y;
                        // prefer surfaces at or just below the feet
                        let ypen = if dy > 0.6 { 50.0 } else { dy.abs() * 2.0 };
                        let d = n.pos.distance_squared(Vec3::new(p.x, n.pos.y, p.z)) + ypen;
                        if best.is_none_or(|b| d < b.1) {
                            best = Some((k, d));
                        }
                    }
                }
            }
            if best.is_some() {
                break;
            }
        }
        best.map(|b| b.0)
    }

    pub fn random_node(&self, rng: &mut impl rand::Rng) -> Option<u32> {
        for _ in 0..50 {
            let k = rng.random_range(0..self.nodes.len().max(1)) as u32;
            if !self.nodes.is_empty() && !self.nodes[k as usize].links.is_empty() {
                return Some(k);
            }
        }
        None
    }

    pub fn path(&self, from: Vec3, to: Vec3) -> Option<Vec<Vec3>> {
        let s = self.nearest(from)?;
        let g = self.nearest(to)?;
        if s == g {
            return Some(vec![to]);
        }
        let n = self.nodes.len();
        let mut gs = vec![f32::INFINITY; n];
        let mut came = vec![u32::MAX; n];
        let mut open = BinaryHeap::new();
        gs[s as usize] = 0.0;
        let goal = self.nodes[g as usize].pos;
        open.push(Open { f: self.nodes[s as usize].pos.distance(goal), node: s });
        let mut expanded = 0;
        while let Some(Open { node, .. }) = open.pop() {
            if node == g {
                break;
            }
            expanded += 1;
            if expanded > 40000 {
                return None;
            }
            let gn = gs[node as usize];
            for &(m, c) in &self.nodes[node as usize].links {
                let ng = gn + c + self.danger[m as usize];
                if ng < gs[m as usize] {
                    gs[m as usize] = ng;
                    came[m as usize] = node;
                    open.push(Open { f: ng + self.nodes[m as usize].pos.distance(goal), node: m });
                }
            }
        }
        if came[g as usize] == u32::MAX {
            return None;
        }
        let mut out = Vec::new();
        let mut cur = g;
        while cur != s {
            out.push(self.nodes[cur as usize].pos);
            cur = came[cur as usize];
        }
        out.reverse();
        Some(out)
    }

    /// Drop intermediate waypoints that can be walked straight to.
    pub fn smooth(&self, world: &CollisionWorld, start: Vec3, path: Vec<Vec3>) -> Vec<Vec3> {
        if path.len() < 3 {
            return path;
        }
        let mut out = Vec::new();
        let mut anchor = start;
        let mut i = 0;
        while i < path.len() {
            let mut j = i;
            let mut k = i + 1;
            while k < path.len() && k < i + 14 {
                let p = path[k];
                let flat = (p.y - anchor.y).abs() < 0.1 && path[i..=k].iter().all(|q| (q.y - anchor.y).abs() < 0.1);
                if flat
                    && world.line_clear(anchor + Vec3::Y * 0.3, p + Vec3::Y * 0.3)
                    && world.line_clear(anchor + Vec3::Y * 1.2, p + Vec3::Y * 1.2)
                    && self.corridor_clear(anchor, p)
                {
                    j = k;
                }
                k += 1;
            }
            out.push(path[j]);
            anchor = path[j];
            i = j + 1;
        }
        out
    }

    /// Every cell along a straight line must hold a node at about the same height.
    fn corridor_clear(&self, a: Vec3, b: Vec3) -> bool {
        let d = b - a;
        let steps = (d.length() / (CELL * 0.5)).ceil() as i32;
        for s in 0..=steps {
            let p = a + d * (s as f32 / steps.max(1) as f32);
            let (cx, cz) = self.cell_of(p);
            if cx < 0 || cz < 0 || cx >= self.w || cz >= self.h {
                return false;
            }
            if !self.cell_nodes[(cz * self.w + cx) as usize].iter().any(|&k| (self.nodes[k as usize].pos.y - a.y).abs() < 0.15) {
                return false;
            }
        }
        true
    }

    /// Dijkstra distances from a target node (over reversed links), for flow fields.
    pub fn flow_field(&self, target: u32, out: &mut Vec<f32>) {
        let n = self.nodes.len();
        out.clear();
        out.resize(n, f32::INFINITY);
        // reverse adjacency is implicit: links are mostly symmetric; drops are one-way down,
        // so walking "up" a drop is never suggested.
        let mut rev: Vec<Vec<(u32, f32)>> = vec![Vec::new(); n];
        for (i, node) in self.nodes.iter().enumerate() {
            for &(m, c) in &node.links {
                rev[m as usize].push((i as u32, c));
            }
        }
        let mut open = BinaryHeap::new();
        out[target as usize] = 0.0;
        open.push(Open { f: 0.0, node: target });
        while let Some(Open { f, node }) = open.pop() {
            if f > out[node as usize] {
                continue;
            }
            for &(m, c) in &rev[node as usize] {
                let nd = f + c + self.danger[node as usize];
                if nd < out[m as usize] {
                    out[m as usize] = nd;
                    open.push(Open { f: nd, node: m });
                }
            }
        }
    }

    pub fn nodes_near(&self, p: Vec3, r: f32, out: &mut Vec<u32>) {
        out.clear();
        let (cx, cz) = self.cell_of(p);
        let rc = (r / CELL).ceil() as i32;
        for z in (cz - rc).max(0)..=(cz + rc).min(self.h - 1) {
            for x in (cx - rc).max(0)..=(cx + rc).min(self.w - 1) {
                for &k in &self.cell_nodes[(z * self.w + x) as usize] {
                    if self.nodes[k as usize].pos.distance_squared(p) < r * r {
                        out.push(k);
                    }
                }
            }
        }
    }
}
