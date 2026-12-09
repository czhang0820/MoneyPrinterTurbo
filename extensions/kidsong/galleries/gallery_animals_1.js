// 1920 × 1920. Text-free, deterministic pose checks at 0.3, 1 and 1.7 seconds.
export default function build(K) {
  K.sky("#e4eff3", "#f7f5eb");
  const colors = ["#e9f4ec","#fff4e3","#f7eae0","#eaf1f9"];
  const examples = [
    ["goat",1.4,0],
    ["rooster",1.4,0],
    ["hen",1.4,0],
    ["donkey",1.4,0],
    ["turkey",1.4,0],
    ["goose",1.32,0],
    ["giraffe",1.22,33],
    ["zebra",1.4,0],
    ["tiger",1.24,0],
    ["panda",1.56,0],
    ["kangaroo",1.22,0],
    ["polarbear",1.46,0],
    ["hippo",1.32,0],
    ["rhino",1.32,0],
  ];
  const cols = 4, rowHeight = 464, cellWidth = 462;
  const cells = examples.map(([kind, s, dy, size], i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const count = Math.min(cols, examples.length - row * cols);
    const x = 960 + (col - (count - 1) / 2) * cellWidth;
    const y = 254 + row * rowHeight;
    K.el("rect", { x: x - 216, y: y - 214, width: 432, height: 432,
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
