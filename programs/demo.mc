// KURAL 30
// Her satır, üstündeki satırdan tek bir basit kuralla doğar:
// yeni nokta = sol komşu XOR (kendisi VEYA sağ komşu).
// Bu kadar basit bir kuraldan düzensiz bir desen çıkar.

char screen[1024] @ 0x10000000;
int KEYS   @ 0x20000000;
int FRAME  @ 0x20000004;
int RANDOM @ 0x20000008;
int SCORE  @ 0x2000000c;

const int ROWS = 32;

int row;        // 32 nokta, tek bir sayının 32 biti
int count;

void scroll() {
  for (int i = 0; i < 992; i++) {
    screen[i] = screen[i + 32];
  }
}

void draw() {
  int bits = row;
  for (int x = 31; x >= 0; x--) {
    screen[992 + x] = bits & 1 ? 2 + (count & 3) : 0;
    bits >>= 1;
  }
}

int rule30(int cells) {
  int left = cells << 1 | cells >> 31 & 1;            // kenarlar birbirine bağlı
  int right = cells >> 1 & 0x7fffffff | cells << 31;
  return right ^ (cells | left);
}

int main() {
  row = 1 << 16;
  while (1) {
    scroll();
    draw();
    count++;
    SCORE = count;
    if (KEYS & 16) row = RANDOM;                      // boşluk: yeni başlangıç
    else row = rule30(row);
    FRAME = 1;
  }
}
