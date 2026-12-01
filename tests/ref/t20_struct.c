#include <stdio.h>
#include <string.h>

enum Szin { PIROS, ZOLD = 5, KEK };

struct Pont {
    int x;
    int y;
};

typedef struct {
    char nev[20];
    int kor;
    double atlag;
    struct Pont hely;
    int jegyek[3];
} Tanulo;

typedef int Egesz;
typedef struct Elem {
    int ertek;
    struct Elem *kov;
} Elem;

struct Pont eltol(struct Pont p, int dx, int dy)
{
    p.x += dx;
    p.y += dy;
    return p;
}

void novel(Tanulo *t)
{
    t->kor++;
    t->atlag = t->atlag + 0.5;
    t->hely.x = t->hely.x * 2;
    t->jegyek[1] = 5;
}

double osszeg(const Tanulo t[], int n)
{
    double s = 0;
    int i;
    for (i = 0; i < n; i++)
        s += t[i].atlag;
    return s;
}

Tanulo legjobb(Tanulo a, Tanulo b) { return a.atlag >= b.atlag ? a : b; }

struct Pont origo = {0, 0};
Tanulo alap = {"senki", 1, 1.5, {7, 8}, {1, 2, 3}};

int main(void)
{
    struct Pont p = {3, 4}, q, *pp = &p;
    Tanulo t[2] = {{"Anna", 16, 4.5, {1, 2}, {5, 4, 5}}, {"Bela", 17, 3.25}};
    Tanulo jobb;
    Egesz e = KEK;
    Elem a, b, c, *it;
    enum Szin sz = ZOLD;

    q = eltol(p, 10, -1);
    printf("%d %d %d %d\n", p.x, p.y, q.x, q.y);
    printf("%d %d\n", pp->x + (*pp).y, eltol(q, 1, 1).x);
    novel(&t[0]);
    novel(t + 1);
    printf("%s %d %.2f %d %d %d\n", t[0].nev, t[0].kor, t[0].atlag, t[0].hely.x, t[0].jegyek[1], t[0].jegyek[2]);
    printf("%s %d %.2f %d %d %d\n", t[1].nev, t[1].kor, t[1].atlag, t[1].hely.y, t[1].jegyek[0], t[1].jegyek[1]);
    printf("%.2f\n", osszeg(t, 2));
    jobb = legjobb(t[0], t[1]);
    strcpy(jobb.nev, "Csaba");
    printf("%s %s %d\n", jobb.nev, t[0].nev, (int)strlen(jobb.nev));
    printf("%d %d %d %d\n", e, sz, PIROS, sz == ZOLD);
    printf("%d %d\n", (int)sizeof(struct Pont), (int)(sizeof(t) / sizeof(t[0])));
    a.ertek = 1; b.ertek = 2; c.ertek = 3;
    a.kov = &b; b.kov = &c; c.kov = NULL;
    for (it = &a; it != NULL; it = it->kov)
        printf("%d ", it->ertek);
    printf("\n%s %d %.1f %d %d %d %d\n", alap.nev, alap.kor, alap.atlag, alap.hely.y, alap.jegyek[2], origo.x, origo.y);
    alap = t[1];
    q = *pp;
    printf("%s %d %d\n", alap.nev, q.x, q.y);
    switch (sz) { case ZOLD: printf("zold\n"); break; default: printf("mas\n"); }
    return 0;
}
