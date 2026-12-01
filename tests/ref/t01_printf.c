#include <stdio.h>
int main(void)
{
    int a = 42, n = -7;
    unsigned int u = 3000000000u;
    double d = 3.14159265358979;
    float f = 2.5f;
    char c = 'x';
    char s[] = "hello";
    printf("[%d] [%5d] [%-5d] [%05d] [%+d] [% d]\n", a, a, a, a, a, a);
    printf("[%d] [%5d] [%-5d] [%05d] [%+d]\n", n, n, n, n, n);
    printf("[%u] [%x] [%X] [%o] [%#x] [%#o]\n", u, 255, 255, 8, 255, 8);
    printf("[%c] [%3c] [%-3c] [%s] [%8s] [%-8s] [%.3s]\n", c, c, c, s, s, s, s);
    printf("[%f] [%.2f] [%10.3f] [%-10.1f] [%010.2f] [%+.1f]\n", d, d, d, d, d, d);
    printf("[%e] [%.2e] [%E] [%g] [%g] [%g] [%g]\n", d, d, 12345.678, d, 0.00001234, 1e10, 100.0);
    printf("[%.0f] [%.0f] [%5.1f%%] [%f]\n", 2.4, 2.6, 99.5, f);
    printf("[%*d] [%-*d] [%.*f]\n", 6, a, 6, a, 2, d);
    printf("[%ld] [%lu] [%hd] [%i] [%lf]\n", 123456789L, 4000000000UL, (short)-5, a, d);
    printf("[%.3d] [%8.3f] [%-8.3f] [%08.3f] [%g] [%g]\n", 7, -d, -d, -d, 0.5, 123456789.0);
    printf("%d %s %c %.1f\n", 1, "two", '3', 4.0);
    printf("no newline");
    printf("\ttab\\ \"q\" \x41 \101\n");
    return 0;
}
