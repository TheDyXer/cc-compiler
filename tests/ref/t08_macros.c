#include <stdio.h>
#define SIZE 4
#define DOUBLE(x) ((x) * 2)
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#define AREA (SIZE * SIZE)
#define GREETING "hi"
#define SQ(x) ((x) * (x))
#define DEBUG
#ifdef DEBUG
#define LEVEL 2
#else
#define LEVEL 0
#endif
#ifndef MISSING
#define FOUND 1
#endif
#if LEVEL > 1 && defined(DEBUG)
#define DEEP 1
#else
#define DEEP 0
#endif
#undef SIZE
#define SIZE 6
#define LONG_ONE (1 + \
                  2)
int main(void)
{
    int t[SIZE];
    printf("%d %d %d %d\n", SIZE, DOUBLE(3 + 1), MAX(3, 7), AREA);
    printf("%s %d %d %d\n", GREETING, LEVEL, FOUND, DEEP);
    printf("%d %d\n", SQ(1 + 2), MAX(DOUBLE(2), SQ(2) + 1));
    printf("%d %d\n", (int)(sizeof(t) / sizeof(t[0])), LONG_ONE);
#if 0
    printf("never\n");
#elif SIZE == 6
    printf("six\n");
#else
    printf("other\n");
#endif
    /* a block
       comment */
    printf("end\n"); // line comment
    return 0;
}
