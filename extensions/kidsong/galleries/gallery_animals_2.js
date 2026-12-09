// 1920 × 1920. Text-free, deterministic pose checks at 0.3, 1 and 1.7 seconds.
export default function build(K) {
  K.sky("#e7ecf4", "#faf3e9");
  const colors = ["#ebeef9","#f6ebf0","#eaf2e2","#fff2dc"];
  const examples = [
    ["penguin",1.38,0],
    ["crocodile",1.16,0],
    ["snake",1.45,0],
    ["fox",1.27,0],
    ["deer",1.37,10],
    ["squirrel",1.3,0],
    ["hedgehog",1.48,0],
    ["mouse",1.45,0],
    ["raccoon",1.3,0],
    ["koala",1.53,0],
    ["sloth",1.52,0],
    ["camel",1.26,8],
    ["dinosaur",1.29,0],
    ["unicorn",1.28,0],
    ["dragon",1.29,0],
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
