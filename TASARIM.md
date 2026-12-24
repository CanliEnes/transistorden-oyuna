# Transistörden Oyuna: tasarım

**Tek cümle:** Tarayıcıda oynanan bir yılan oyunu; yakınlaştıkça oyunun kaynak kodu, makine kodu, işlemci blokları, NAND kapıları ve transistörler kesintisiz görünür, hepsi o an gerçekten çalışır.

## Dürüstlük kuralı
Ekrandaki hiçbir sinyal süs değildir. Oyun, NAND kapılarından kurulu RV32I işlemcide çalışır; parlayan kapı o an gerçekten 1'dir.

## Katmanlar
1. Oyun: `programs/snake.mc` (kendi küçük C benzeri dilimiz)
2. Derleyici: MiniC -> RV32I assembly -> makine kodu, satır eşlemesiyle
3. İşlemci: tek çevrimli RV32I, yalnız 2 girişli NAND + D flip-flop
4. Kapı: her NAND = 4 CMOS transistör (2 pMOS paralel, 2 nMOS seri)

## Doğrulama
- `src/core/emulator.ts` bağımsız referans; kapı işlemcisi her komutta onunla karşılaştırılır (pc, yazmaçlar, bellek yazımları).
- Rastgele komut üretimi + oyunun kendisi kilit adımda.
- Sonraki aşama: resmî riscv-tests.

## Sınırlar
- D flip-flop benzetimde tek parça sayılır (içi 6 NAND olarak gösterilebilir). RAM kapılardan kurulu değildir.
- Kesme, ayrıcalık seviyesi, çarpma komutu yok.
