#include <stdio.h>
int main(void)
{
    int a = 5, b, t[4] = {1, 2, 3, 4}, *p = t;
    double d = 1.5;
    char c = 'a';
    b = a++;
    printf("%d %d\n", a, b);
    b = ++a;
    printf("%d %d\n", a, b);
    b = a--;
    printf("%d %d\n", a, b);
    b = --a;
    printf("%d %d\n", a, b);
    a += 3; a -= 1; a *= 2; a /= 3; a %= 4;
    printf("%d\n", a);
    a = 6; a <<= 2; a >>= 1; a |= 1; a &= 14; a ^= 5;
    printf("%d\n", a);
    d += 1; d *= 2; d /= 4; d -= 0.25; d++;
    printf("%.2f\n", d);
    c++;
    c += 2;
    printf("%c\n", c);
    b = *p++;
    printf("%d %d\n", b, *p);
    b = (*p)++;
    printf("%d %d\n", b, *p);
    b = *++p;
    printf("%d\n", b);
    t[3] *= t[0] + 1;
    t[0]--;
    printf("%d %d %d %d\n", t[0], t[1], t[2], t[3]);
    a = 7;
    a /= 2.0;
    printf("%d\n", a);
    printf("%d\n", (a = 2, b = 3, a + b));
    c = 120;
    c += 10;
    printf("%d\n", c);
    return 0;
}
