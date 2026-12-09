// 1920 × 1920. Text-free, deterministic pose checks at 0.3, 1 and 1.7 seconds.
export default function build(K) {
  K.sky("#e3f1e8", "#faf4e8");
  const colors = ["#edf5e5","#fef2df","#e8f5f3","#f7ebef"];
  const examples = [
    ["bee",1.47,14],
    ["ladybug",1.58,17],
    ["ant",1.5,15],
    ["caterpillar",1.6,19],
    ["snail",1.48,16],
    ["dragonfly",1.46,17],
    ["firefly",1.5,15],
    ["parrot",1.35,15],
    ["swan",1.4,15],
    ["flamingo",1.35,0],
    ["peacock",1.27,50],
    ["eagle",1.45,15],
  ];
  const cols = 4, rowHeight = 585, cellWidth = 462;
  const cells = examples.map(([kind, s, dy, size], i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const count = Math.min(cols, examples.length - row * cols);
    const x = 960 + (col - (count - 1) / 2) * cellWidth;
    const y = 370 + row * rowHeight;
    K.el("rect", { x: x - 216, y: y - 271, width: 432, height: 524,
      rx: 36, fill: colors[(row + col) % colors.length] }, K.layers.back);
    const animal = K.animal(kind, { size, name: size ? kind + "-" + size : kind });
    return { animal, x, y: y + dy, s };
  });
  return (t) => {
    cells.forEach(({ animal, x, y, s }, i) => {
      const phase = t * 4 + i * 0.83;
      const flap = 0.5 + 0.5 * Math.sin(phase);
      const hop = 9 * Math.max(0, Math.sin(phase - 0.65));
      const mouth = 0.93 * Math.max(0, Math.sin(t * 6 + i * 0.65));
      animal.set({ x, y, s, flap, mouth, hop, rot: 3 * Math.sin(phase - 0.3) });
    });
  };
}
