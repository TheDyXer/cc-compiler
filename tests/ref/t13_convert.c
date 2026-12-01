#include <stdio.h>
int main(void)
{
    char c = 65;
    unsigned char uc = 250;
    short s = -3;
    unsigned short us = 65535;
    int i = 300;
    unsigned int u = 10;
    long l = 100000L;
    float f = 3.7f;
    double d = -2.9;
    c = i; printf("%d\n", c);
    uc = uc + 10; printf("%d\n", uc);
    i = uc * 2 + s; printf("%d\n", i);
    us = us + 1; printf("%d\n", us);
    i = f; printf("%d\n", i);
    i = d; printf("%d\n", i);
    f = 7 / 2; printf("%.1f\n", f);
    f = 7 / 2.0f; printf("%.1f\n", f);
    d = 1 / 3 * 3.0; printf("%.1f\n", d);
    d = 1.0 / 3 * 3; printf("%.1f\n", d);
    printf("%d\n", u - 20 > 0);
    printf("%d\n", (int)u - 20 > 0);
    printf("%ld %d\n", l * 3, (int)(l / 7));
    printf("%d %d\n", (char)200, (unsigned char)-1);
    printf("%d %d\n", (int)'A' + 1, 'A' < 'a');
    printf("%.3f %.3f\n", (double)(float)0.1, (float)1 / 3);
    printf("%d\n", (int)(3.999 * 100) / 100);
    printf("%u\n", (unsigned int)-1);
    printf("%d %d %d\n", (int)sizeof(char), (int)sizeof(int), (int)sizeof(double));
    printf("%d %d %d\n", (int)sizeof(short), (int)sizeof(long), (int)sizeof(float));
    i = 'a' * 1.5; printf("%d\n", i);
    return 0;
}
