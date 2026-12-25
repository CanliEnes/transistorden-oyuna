# Transistörden Oyuna

Tarayıcıda oynanan bir yılan oyunu. Tekerleği çevirdikçe oyunun içine girersin: önce kaynak kodu, sonra makine kodu, işlemci, NAND kapıları ve en dipte transistörler. Hepsi aynı anda ve gerçekten çalışır; ekranda parlayan her tel o an gerçekten 1'dir.

**[Tarayıcıda oyna](https://canlienes.github.io/transistorden-oyuna/)**: kurulum gerekmez, telefon ekranına da uyar.

![Oyundan işlemciye bütün katmanlar](docs/katmanlar.jpg)

![İşlemci, bloklar ve sinyaller](docs/islemci.jpg)

![Bir NAND kapısının dört transistörü](docs/transistor.jpg)

## Kendi bilgisayarında çalıştırma

Node.js 24 gerekir.

```sh
git clone https://github.com/CanliEnes/transistorden-oyuna.git
cd transistorden-oyuna
npm install
npm run dev
```

Sonra tarayıcıda http://localhost:5173 adresini aç. Testler için `npm test`, yayınlanacak sürüm için `npm run build`.

## Tuşlar

| Tuş | Ne yapar |
|---|---|
| Yön tuşları ya da WASD (telefonda parmağını kaydır) | Yılanı oynatır |
| Tekerlek, `+` ve `-` (telefonda iki parmak) | İçeri girer, dışarı çıkar |
| `1` … `6` | Doğrudan bir katmana gider |
| `P`, `N` | Duraklatır, tek komut ilerletir |
| `K` | Bütün katmanları yandan gösterir |

## Nasıl çalışıyor?

1. **Oyun** `programs/snake.mc` dosyasında, bu proje için yaptığım küçük C benzeri dille yazılı (MiniC).
2. **Derleyici** (`src/lang`) bu metni RISC-V işlemcilerin anladığı 32 bitlik komutlara çevirir.
3. **İşlemci** (`src/core/cpu-netlist.ts`) 14.924 NAND kapısı ve 1.024 flip-flop'tan (bir bit saklayan devre) kurulur. NAND, iki girişi de 1 ise 0, yoksa 1 veren kapıdır.
4. **Transistörler:** her NAND dört transistördür; hangisinin iletimde olduğu kapının o anki girişlerinden bulunur.

Kapıları tek tek hesaplamak yavaş olurdu. `src/core/packed.ts` aynı türden 32 kapıyı tek bir tam sayı işlemiyle hesaplar. Ryzen 3 işlemcili eski bir masaüstünde saniyede yaklaşık 900 bin komut çalışıyor.

## Doğru çalıştığını nereden biliyoruz?

- `src/core/emulator.ts` aynı işlemcinin kapısız, ayrı yazılmış bir sürümüdür. 220 bin rastgele komutta kapılarla bu sürüm **her komuttan sonra** karşılaştırılır.
- Oyunun kendisi de iki sürümde aynı oynanır ve aynı sonucu verir.
- Bozulmuş bir kapının karşılaştırmada yakalandığı da ayrıca sınanır.
- Derleyici rastgele ifadelerle denenir.

45 test yaklaşık 8 saniyede biter.

## Sınırlar

- Flip-flop'lar ve RAM kapılardan kurulu değil, tek parça sayılır.
- Kapıların gecikmesi görsel olarak dalga dalga gösterilir, gerçek saniyelerle ölçülmez. Transistör ya açık ya kapalıdır; gerilim eğrisi hesaplanmaz.
- İşlemcide çarpma, bölme, kesme ve işletim sistemi desteği yok. Çarpma ve bölmeyi derleyici toplama ve kaydırmayla yapar.
- RISC-V'nin resmî test paketi (riscv-tests) henüz çalıştırılmadı.
