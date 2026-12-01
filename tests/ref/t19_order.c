#include <stdio.h>
int counter = 0;
int next(void) { counter++; printf("<%d>", counter); return counter; }
int two(int a, int b) { return a * 10 + b; }
int main(void)
{
    int i = 5, t[4] = {0, 0, 0, 0};
    printf(" %d %d %d\n", next(), next(), next());
    printf(" %d\n", two(next(), next()));
    printf(" %d\n", next() - next() * next());
    t[next() - 9] = next();
    printf(" %d %d %d %d\n", t[0], t[1], t[2], t[3]);
    printf("%d %d\n", i, i + 1);
    return 0;
}
