#include <stdio.h>
#include <limits.h>
int main(void)
{
    int a = 17, b = 5, m = -17;
    unsigned int u = 4294967295u, v = 1;
    short sh;
    char ch;
    unsigned char uc;
    printf("%d %d %d %d\n", a / b, a % b, m / b, m % b);
    printf("%d %d\n", a / -b, a % -b);
    printf("%d %d %d %d %d\n", a & b, a | b, a ^ b, ~a, a << 3);
    printf("%d %d %u\n", m >> 2, a >> 1, u >> 28);
    printf("%u %u\n", u + v, v - 2);
    printf("%d %d\n", -1 < 1u, -1 < 1);
    sh = 70000;
    ch = 200;
    uc = 300;
    printf("%d %d %d\n", sh, ch, uc);
    printf("%d %d\n", INT_MAX, INT_MIN);
    printf("%d %d %d\n", 7 / 2 * 2, 7 * 2 / 2, (7 + 2) % 4);
    printf("%d %d %d %d\n", 5 > 3, 5 < 3, 5 == 5, 5 != 5);
    printf("%d %d %d\n", !0, !5, !!7);
    printf("%d\n", 'a' + 1);
    printf("%d %d\n", 0x1F, 017);
    printf("%u\n", 3000000000u / 7);
    printf("%d\n", (int)(u % 1000));
    printf("%d %d\n", 46341 * 46340, 65536 * 32767);
    printf("%u\n", 65536u * 65535u);
    return 0;
}
