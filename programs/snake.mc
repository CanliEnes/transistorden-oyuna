// YILAN
// Bu dosya MiniC ile yazıldı. Derleyici onu RV32I komutlarına çevirir,
// komutları da NAND kapılarından kurulu işlemci çalıştırır.

// Donanım: bu adreslere yazmak ekrana, sese ve skora gider.
char screen[1024] @ 0x10000000;   // 32 x 32 nokta, her biri bir renk
int KEYS   @ 0x20000000;          // basılı tuşlar
int FRAME  @ 0x20000004;          // "kare bitti, sonrakini bekle"
int RANDOM @ 0x20000008;          // her okumada yeni bir rastgele sayı
int SCORE  @ 0x2000000c;
int TONE   @ 0x20000010;          // ses frekansı, 0 = sessiz

// Renkler
const int EMPTY = 0;
const int WALL  = 1;
const int BODY  = 2;              // gövde çizgili: 2 ve 3
const int HEAD  = 4;
const int FOOD  = 5;
const int BONUS = 6;
const int TEXT  = 7;
const int DEAD  = 8;

// Yönler: 0 yukarı, 1 sağ, 2 aşağı, 3 sol. Tersini bulmak için ^ 2.
int stepX[] = {0, 1, 0, -1};
int stepY[] = {-1, 0, 1, 0};

// Yılan: halka biçiminde kullanılan bir dizi. head en yeni parça.
const int LONGEST = 1024;
char bodyX[LONGEST];
char bodyY[LONGEST];
int head;
int length;
int grow;                         // daha kaç parça uzayacak

int direction;
int turns[2];                     // sırada bekleyen dönüşler
int waiting;
int oldKeys;

int score;
int eaten;
int foodX;
int foodY;
int bonusX;
int bonusY;
int bonusTime;                    // 0 = bonus yok
int toneTime;
int hunger;                       // son yemden beri atılan adım
int auto;                         // 1 = oyun kendi kendini oynuyor

// Harfler: 5 satır, her satırda 4 nokta.
char title[] = {
  0b1001, 0b1001, 0b0110, 0b0100, 0b0100,   // Y
  0b1110, 0b0100, 0b0100, 0b0100, 0b1110,   // I
  0b1000, 0b1000, 0b1000, 0b1000, 0b1110,   // L
  0b0110, 0b1001, 0b1111, 0b1001, 0b1001,   // A
  0b1001, 0b1101, 0b1011, 0b1001, 0b1001    // N
};
char digits[] = {
  0b111, 0b101, 0b101, 0b101, 0b111,   0b010, 0b110, 0b010, 0b010, 0b111,
  0b111, 0b001, 0b111, 0b100, 0b111,   0b111, 0b001, 0b111, 0b001, 0b111,
  0b101, 0b101, 0b111, 0b001, 0b001,   0b111, 0b100, 0b111, 0b001, 0b111,
  0b111, 0b100, 0b111, 0b101, 0b111,   0b111, 0b001, 0b010, 0b010, 0b010,
  0b111, 0b101, 0b111, 0b101, 0b111,   0b111, 0b101, 0b111, 0b001, 0b111
};

int cell(int x, int y) {
  return screen[y * 32 + x];
}

void plot(int x, int y, int color) {
  screen[y * 32 + x] = color;
}

void beep(int frequency, int frames) {
  TONE = frequency;
  toneTime = frames;
}

// Kareyi bitirir. Tuşlar kare başına bir kez okunur.
void endFrame() {
  if (toneTime) {
    toneTime--;
    if (toneTime == 0) TONE = 0;
  }
  FRAME = 1;
}

void drawTitle() {
  for (int letter = 0; letter < 5; letter++) {
    for (int row = 0; row < 5; row++) {
      int bits = title[letter * 5 + row];
      for (int i = 0; i < 4; i++) {
        if (bits & (8 >> i)) plot(4 + letter * 5 + i, 4 + row, TEXT);
      }
    }
  }
}

void drawDigit(int digit, int x, int y) {
  for (int row = 0; row < 5; row++) {
    int bits = digits[digit * 5 + row];
    for (int i = 0; i < 3; i++) {
      if (bits & (4 >> i)) plot(x + i, y + row, TEXT);
    }
  }
}

// Sayıyı ortalayarak yazar.
void drawNumber(int value, int y) {
  int count = 1;
  for (int rest = value / 10; rest; rest /= 10) count++;
  int x = 16 + count * 2;
  while (count > 0) {
    x -= 4;
    drawDigit(value % 10, x, y);
    value /= 10;
    count--;
  }
}

void clearScreen() {
  for (int i = 0; i < 1024; i++) screen[i] = EMPTY;
  for (int i = 0; i < 32; i++) {
    plot(i, 0, WALL);
    plot(i, 31, WALL);
    plot(0, i, WALL);
    plot(31, i, WALL);
  }
}

// Rastgele boş bir yer bulur. Şansı tutmazsa sırayla arar.
int findEmpty() {
  int place = RANDOM & 1023;
  for (int tries = 0; tries < 24; tries++) {
    if (screen[place] == EMPTY) return place;
    place = RANDOM & 1023;
  }
  for (int tries = 0; tries < 1024; tries++) {
    if (screen[place] == EMPTY) return place;
    place = (place + 1) & 1023;
  }
  return -1;
}

void placeFood() {
  int place = findEmpty();
  if (place < 0) return;          // ekran doldu
  foodX = place & 31;
  foodY = place >> 5;
  hunger = 0;
  plot(foodX, foodY, FOOD);
}

void placeBonus() {
  int place = findEmpty();
  if (place < 0) return;
  bonusX = place & 31;
  bonusY = place >> 5;
  bonusTime = 160;
}

void updateBonus() {
  if (bonusTime == 0) return;
  bonusTime--;
  if (bonusTime == 0) plot(bonusX, bonusY, EMPTY);
  else plot(bonusX, bonusY, bonusTime & 4 ? BONUS : TEXT);   // yanıp söner
}

void newGame() {
  clearScreen();
  if (auto) drawTitle();
  head = 0;
  length = 1;
  grow = 4;
  direction = 1;
  waiting = 0;
  score = 0;
  eaten = 0;
  bonusTime = 0;
  bodyX[0] = 6;
  bodyY[0] = 20;
  plot(6, 20, HEAD);
  placeFood();
  SCORE = 0;
}

// Yeni basılan yön tuşlarını sıraya koyar; en çok iki dönüş bekler.
void readKeys() {
  int keys = KEYS;
  int pressed = keys & ~oldKeys;
  oldKeys = keys;
  for (int d = 0; d < 4; d++) {
    if ((pressed & (1 << d)) && waiting < 2) {
      turns[waiting] = d;
      waiting++;
    }
  }
}

void turn() {
  if (waiting == 0) return;
  int wanted = turns[0];
  turns[0] = turns[1];
  waiting--;
  if (wanted != (direction ^ 2)) direction = wanted;   // geri dönülmez
}

int isFree(int x, int y) {
  if (bonusTime && x == bonusX && y == bonusY) return 1;
  int c = cell(x, y);
  return c == EMPTY || c >= FOOD && c <= BONUS;
}

int distance(int a, int b) {
  return a > b ? a - b : b - a;
}

// Açılış ekranında yılanı yöneten küçük yapay oyuncu:
// yeme yaklaşan, ama çıkışı olan yönü seçer.
void think() {
  int best = -1000;
  int choice = direction;
  for (int d = 0; d < 4; d++) {
    int x = bodyX[head] + stepX[d];
    int y = bodyY[head] + stepY[d];
    if (!isFree(x, y)) continue;
    int exits = isFree(x + 1, y) + isFree(x - 1, y) + isFree(x, y + 1) + isFree(x, y - 1);
    int points = exits - 4 * (distance(x, foodX) + distance(y, foodY));
    if (exits == 0) points -= 500;
    if (points > best) {
      best = points;
      choice = d;
    }
  }
  direction = choice;

  hunger++;
  if (hunger > 250) {             // ulaşamıyor: yemi başka yere taşı
    plot(foodX, foodY, EMPTY);
    placeFood();
  }
}

// Yılanı bir adım ilerletir. Çarparsa 0 döndürür.
int move() {
  int x = bodyX[head] + stepX[direction];
  int y = bodyY[head] + stepY[direction];

  // Önce kuyruğu çek: baş, kuyruğun boşalttığı yere girebilir.
  // Büyürken kuyruk yerinde kalır.
  if (grow == 0) {
    int tail = (head - length + 1) & (LONGEST - 1);
    plot(bodyX[tail], bodyY[tail], EMPTY);
  }

  int hit = cell(x, y);
  if (bonusTime && x == bonusX && y == bonusY) hit = BONUS;
  if (hit != EMPTY && hit != FOOD && hit != BONUS) return 0;
  if (grow) {
    grow--;
    length++;
  }

  plot(bodyX[head], bodyY[head], BODY + (head & 1));
  head = (head + 1) & (LONGEST - 1);
  bodyX[head] = x;
  bodyY[head] = y;
  plot(x, y, HEAD);

  if (hit == FOOD) {
    eaten++;
    grow += 2;
    score += 10;
    SCORE = score;
    beep(660, 2);
    placeFood();
    if (eaten % 5 == 0 && bonusTime == 0) placeBonus();
  }
  if (hit == BONUS) {
    score += 20 + bonusTime / 2;  // çabuk yiyen çok kazanır
    SCORE = score;
    bonusTime = 0;
    grow += 3;
    beep(990, 5);
  }
  return 1;
}

// Bir adım kaç kare sürer? Yem yedikçe azalır, yani yılan hızlanır.
int pace() {
  if (auto) return 2;
  int frames = 6 - eaten / 6;
  return frames < 2 ? 2 : frames;
}

// Yılan kuyruktan başa doğru söner.
void melt() {
  int part = (head - length + 1) & (LONGEST - 1);
  int perFrame = length / 32 + 1;
  beep(180, 12);
  for (int left = length; left > 0; ) {
    for (int i = 0; i < perFrame && left > 0; i++) {
      plot(bodyX[part], bodyY[part], DEAD);
      part = (part + 1) & (LONGEST - 1);
      left--;
    }
    endFrame();
  }
}

// Yeni oyuna basılınca 1, kimse basmazsa bir süre sonra 0 döndürür.
int waitForPlayer(int frames) {
  int before = KEYS;              // basılı kalmış tuş sayılmaz
  while (frames > 0) {
    int keys = KEYS;
    if (keys & ~before & 16) return 1;
    before = keys;
    endFrame();
    frames--;
  }
  return 0;
}

// Bir oyunu sonuna kadar oynatır. Açılış ekranında bir tuşa basılırsa 1 döndürür.
int play() {
  newGame();
  int countdown = pace();
  while (1) {
    readKeys();
    if (auto && oldKeys) return 1;
    updateBonus();
    countdown--;
    if (countdown <= 0) {
      if (auto) think();
      else turn();
      if (!move()) return 0;
      countdown = pace();
    }
    endFrame();
  }
}

int main() {
  auto = 1;
  while (1) {
    int started = play();
    if (auto) {
      if (started) {
        SCORE = 0;                // önce bilgisayarın puanı silinir
        auto = 0;
      }
      else melt();
      continue;
    }
    melt();
    clearScreen();
    endFrame();
    drawNumber(score, 13);
    if (!waitForPlayer(240)) auto = 1;
  }
}
