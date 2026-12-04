import { CollisionWorld, STEP_HEIGHT } from './Collision';

/**
 * Multi-level navigation grid + flow field.
 *
 * Every 1 m cell can hold several nodes (street level, a balcony above it,
 * the roof above that…). Nodes are connected to neighbouring cells when the
 * height difference is walkable (stairs/ramps), and with one-way "drop" edges
 * off ledges without a parapet. A Dijkstra pass from the player's node gives
 * every node a `next` hop, so all zombies path-find for the price of one search.
 */
export class NavGrid {
  readonly cell = 1;
  readonly n: number;
  private half: number;
  nodeX!: Float32Array;
  nodeY!: Float32Array;
  nodeZ!: Float32Array;
  /** cellStart[c]..cellStart[c+1] are the nodes in cell c, sorted by height. */
  private cellStart!: Int32Array;
  private inStart!: Int32Array;
  private inFrom!: Int32Array;
  private inCost!: Float32Array;
  dist!: Float32Array;
  next!: Int32Array;
  count = 0;
  /** Node the current flow field leads to. */
  target = -1;

  // heap scratch
  private heapNode!: Int32Array;
  private heapKey!: Float32Array;

  constructor(private world: CollisionWorld) {
    this.half = world.half;
    this.n = Math.round((this.half * 2) / this.cell);
    this.build();
  }

  private cx(x: number): number {
    return Math.floor((x + this.half) / this.cell);
  }

  private build(): void {
    const w = this.world;
    const n = this.n;
    const xs: number[] = [];
    const ys: number[] = [];
    const zs: number[] = [];
    const cellStart = new Int32Array(n * n + 1);
    const R = 0.38;

    for (let cz = 0; cz < n; cz++) {
      for (let cx = 0; cx < n; cx++) {
        cellStart[cz * n + cx] = xs.length;
        const x = -this.half + (cx + 0.5) * this.cell;
        const z = -this.half + (cz + 0.5) * this.cell;
        const heights = [0];
        w.forEachAt(x, z, (s) => {
          if (s.walk && CollisionWorld.containsXZ(s, x, z)) heights.push(CollisionWorld.top(s, x, z));
        });
        heights.sort((a, b) => a - b);
        let last = -10;
        for (const h of heights) {
          if (h - last < 0.25) continue;
          // Must actually be the ground you'd stand on at this height…
          const g = w.groundHeight(x, z, h + 0.02);
          if (Math.abs(g - h) > 0.05) continue;
          // …with room to stand.
          if (w.circleBlocked(x, z, R, h, 1.7)) continue;
          if (w.ceilingHeight(x, z, h) - h < 1.85) continue;
          xs.push(x);
          ys.push(h);
          zs.push(z);
          last = h;
        }
      }
    }
    cellStart[n * n] = xs.length;
    this.count = xs.length;
    this.nodeX = Float32Array.from(xs);
    this.nodeY = Float32Array.from(ys);
    this.nodeZ = Float32Array.from(zs);
    this.cellStart = cellStart;

    // Directed edges, stored then converted into an incoming-edge CSR.
    const eFrom: number[] = [];
    const eTo: number[] = [];
    const eCost: number[] = [];
    const nodesIn = (cx: number, cz: number): [number, number] => {
      if (cx < 0 || cz < 0 || cx >= n || cz >= n) return [0, 0];
      const c = cz * n + cx;
      return [cellStart[c], cellStart[c + 1]];
    };
    const hasNear = (cx: number, cz: number, h: number): boolean => {
      const [s, e] = nodesIn(cx, cz);
      for (let i = s; i < e; i++) if (Math.abs(this.nodeY[i] - h) < 0.6) return true;
      return false;
    };
    /** True if the ground between two nodes rises smoothly (a ramp), not as a ledge. */
    const isSlope = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean => {
      for (const t of [0.25, 0.5, 0.75]) {
        const y = ay + (by - ay) * t;
        const g = w.groundHeight(ax + (bx - ax) * t, az + (bz - az) * t, y + 0.3);
        if (Math.abs(g - y) > 0.14) return false;
      }
      return true;
    };
    const dirs = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];
    for (let cz = 0; cz < n; cz++) {
      for (let cx = 0; cx < n; cx++) {
        const [as, ae] = nodesIn(cx, cz);
        for (let a = as; a < ae; a++) {
          const ax = this.nodeX[a], ay = this.nodeY[a], az = this.nodeZ[a];
          for (const [ox, oz] of dirs) {
            const diag = ox !== 0 && oz !== 0;
            const [bs, be] = nodesIn(cx + ox, cz + oz);
            for (let b = bs; b < be; b++) {
              const by = this.nodeY[b];
              const dh = by - ay;
              const mx = (ax + this.nodeX[b]) / 2;
              const mz = (az + this.nodeZ[b]) / 2;
              // steps within climbing height, or steeper but continuous slopes (stairs / ramps)
              if (Math.abs(dh) <= STEP_HEIGHT + 0.12 || (Math.abs(dh) <= 1.0 && isSlope(ax, ay, az, this.nodeX[b], by, this.nodeZ[b]))) {
                if (diag && (!hasNear(cx + ox, cz, ay) || !hasNear(cx, cz + oz, ay))) continue;
                const g = w.groundHeight(mx, mz, Math.max(ay, by) + 0.05);
                if (Math.abs(g - (ay + by) / 2) > 0.6) continue;
                if (w.circleBlocked(mx, mz, 0.3, g, 1.7)) continue;
                eFrom.push(a);
                eTo.push(b);
                eCost.push(diag ? 1.414 : 1);
              } else if (!diag && dh < -0.6 && dh > -4.6) {
                // Drop off a ledge: nothing blocks at the top, and the edge really is open air.
                if (w.circleBlocked(mx, mz, 0.3, ay, 1.7)) continue;
                const g = w.groundHeight(mx, mz, ay + 0.05);
                if (g > ay - 0.4) continue;
                eFrom.push(a);
                eTo.push(b);
                eCost.push(2 + -dh * 0.6);
              }
            }
          }
        }
      }
    }

    const N = this.count;
    const inStart = new Int32Array(N + 1);
    for (const t of eTo) inStart[t + 1]++;
    for (let i = 0; i < N; i++) inStart[i + 1] += inStart[i];
    const fill = inStart.slice(0, N);
    const inFrom = new Int32Array(eTo.length);
    const inCost = new Float32Array(eTo.length);
    for (let e = 0; e < eTo.length; e++) {
      const slot = fill[eTo[e]]++;
      inFrom[slot] = eFrom[e];
      inCost[slot] = eCost[e];
    }
    this.inStart = inStart;
    this.inFrom = inFrom;
    this.inCost = inCost;
    this.dist = new Float32Array(N).fill(Infinity);
    this.next = new Int32Array(N).fill(-1);
    this.heapNode = new Int32Array(eTo.length + N + 8);
    this.heapKey = new Float32Array(eTo.length + N + 8);
  }

  /** Node for an entity at (x,y,z): the highest node in its cell not above its feet (+step). */
  nodeAt(x: number, y: number, z: number): number {
    const cx = this.cx(x);
    const cz = this.cx(z);
    let best = this.pick(cx, cz, y);
    if (best >= 0) return best;
    // Squeezed against a wall: look in neighbouring cells.
    let bestD = Infinity;
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oz) continue;
        const c = this.pick(cx + ox, cz + oz, y);
        if (c < 0) continue;
        const d = (this.nodeX[c] - x) ** 2 + (this.nodeZ[c] - z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
    }
    return best;
  }

  private pick(cx: number, cz: number, y: number): number {
    if (cx < 0 || cz < 0 || cx >= this.n || cz >= this.n) return -1;
    const c = cz * this.n + cx;
    let best = -1;
    for (let i = this.cellStart[c]; i < this.cellStart[c + 1]; i++) {
      if (this.nodeY[i] <= y + 0.7) best = i;
    }
    return best;
  }

  /** Recompute the flow field toward `target`. */
  update(target: number): void {
    if (target < 0) return;
    this.target = target;
    const dist = this.dist;
    const next = this.next;
    dist.fill(Infinity);
    next.fill(-1);
    const hn = this.heapNode;
    const hk = this.heapKey;
    let size = 0;
    const push = (node: number, key: number) => {
      let i = size++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hk[p] <= key) break;
        hn[i] = hn[p];
        hk[i] = hk[p];
        i = p;
      }
      hn[i] = node;
      hk[i] = key;
    };
    const pop = (): number => {
      const top = hn[0];
      const ln = hn[--size];
      const lk = hk[size];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= size) break;
        if (c + 1 < size && hk[c + 1] < hk[c]) c++;
        if (hk[c] >= lk) break;
        hn[i] = hn[c];
        hk[i] = hk[c];
        i = c;
      }
      hn[i] = ln;
      hk[i] = lk;
      return top;
    };
    dist[target] = 0;
    push(target, 0);
    while (size > 0) {
      const key = hk[0];
      const u = pop();
      if (key > dist[u]) continue;
      for (let e = this.inStart[u]; e < this.inStart[u + 1]; e++) {
        const w = this.inFrom[e];
        const nd = key + this.inCost[e];
        if (nd < dist[w]) {
          dist[w] = nd;
          next[w] = u;
          if (size < hn.length) push(w, nd);
        }
      }
    }
  }
}
