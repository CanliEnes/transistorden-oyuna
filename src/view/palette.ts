import { Color } from "three";

/**
 * Colours of chip layout drawings: green diffusion, red polysilicon, blue metal,
 * yellow contacts. Yellow means "this signal is 1" everywhere on the page.
 */
export const HEX = {
  wafer: "#150f2e",
  slab: "#1f1742",
  ink: "#f1ecff",
  quiet: "#8d82b8",
  green: "#3fbf6b",
  red: "#e8463a",
  blue: "#4c86f0",
  yellow: "#ffd23f",
  orange: "#f08a3c",
  violet: "#7a5cf0",
} as const;

export const color = (hex: string): Color => new Color(hex);

/** Screen colours 0..8 of the game: empty, wall, body, body, head, food, bonus, text, dead. */
export const SCREEN: readonly string[] = ["#221a48", "#4c86f0", "#1f8f4a", "#34b866", "#d9ff8f", "#ff4b3e", "#ffd23f", "#cbbdf5", "#6a5a9c"];

/** Tint of every block on the chip. */
export const BLOCK_TINT: Readonly<Record<string, string>> = {
  "cpu/pc": HEX.yellow,
  "cpu/branch": HEX.orange,
  "cpu/branch/plus4": HEX.orange,
  "cpu/branch/target": HEX.orange,
  "cpu/decoder": HEX.red,
  "cpu/immgen": HEX.red,
  "cpu/regfile/read1": HEX.blue,
  "cpu/regfile/read2": HEX.blue,
  "cpu/regfile/write": HEX.violet,
  "cpu/alu": HEX.green,
  "cpu/alu/adder": HEX.green,
  "cpu/alu/logic": HEX.green,
  "cpu/alu/compare": HEX.green,
  "cpu/alu/shifter/left": HEX.green,
  "cpu/alu/shifter/right": HEX.green,
  "cpu/loadstore": HEX.orange,
  "cpu/writeback": HEX.violet,
};

/** Turkish names of the blocks and what they are for. */
export const BLOCK_NAME: Readonly<Record<string, readonly [string, string]>> = {
  "cpu/pc": ["Program sayacı", "sıradaki komutun adresini tutar"],
  "cpu/branch": ["Dallanma", "sıradaki adresi seçer"],
  "cpu/branch/plus4": ["Sonraki komut", "adrese 4 ekler"],
  "cpu/branch/target": ["Atlama hedefi", "atlanacak adresi toplar"],
  "cpu/decoder": ["Komut çözücü", "32 bitten hangi iş olduğunu anlar"],
  "cpu/immgen": ["Sabit üreteci", "komutun içindeki sayıyı çıkarır"],
  "cpu/regfile/read1": ["Yazmaç okuma 1", "31 yazmaçtan birini seçer"],
  "cpu/regfile/read2": ["Yazmaç okuma 2", "31 yazmaçtan birini seçer"],
  "cpu/regfile/write": ["Yazmaçlar", "31 sayıyı saklar, birini günceller"],
  "cpu/alu": ["Sonuç seçici", "hesap birimlerinden birinin sonucunu alır"],
  "cpu/alu/adder": ["Toplayıcı", "toplar ve çıkarır"],
  "cpu/alu/logic": ["Mantık", "VE, VEYA, ÖZEL VEYA"],
  "cpu/alu/compare": ["Karşılaştırıcı", "eşit mi, küçük mü"],
  "cpu/alu/shifter/left": ["Sola kaydırma", "bitleri sola taşır"],
  "cpu/alu/shifter/right": ["Sağa kaydırma", "bitleri sağa taşır"],
  "cpu/loadstore": ["Bellek kapısı", "belleğe yazar, bellekten okur"],
  "cpu/writeback": ["Geri yazma", "yazmaca girecek değeri seçer"],
};
