// 1920 × 1920. Text-free, deterministic pose checks at 0.3, 1 and 1.7 seconds.
export default function build(K) {
  K.sky("#dceef7", "#eff7f4");
  const colors = ["#e9f2f9","#edf0fa","#e7f4f0","#f9eee7"];
  const examples = [
    ["shark",1.33,5,"baby"],
    ["shark",1.33,5,"mommy"],
    ["shark",1.33,5,"daddy"],
    ["shark",1.33,5,"grandma"],
    ["shark",1.33,5,"grandpa"],
    ["octopus",1.54,0],
    ["crab",1.37,0],
    ["turtle",1.42,0],
    ["starfish",1.55,0],
    ["dolphin",1.4,0],
    ["jellyfish",1.44,-20],
    ["seahorse",1.49,24],
    ["seal",1.41,0],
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
