#include <stdio.h>
#include <stdlib.h>
const int LIMIT = 3;
int table[3][2] = {{1, 2}, {3, 4}, {5, 6}};
char name[] = "global";
char *msg = "text";
double rate = 1.5 * 2;
int single = 9;
int *gp = &single;
int *first = &table[1][0];
unsigned char flags = 255;
static double zero;
int main(void)
{
    int i, j;
    for (i = 0; i < LIMIT; i++) for (j = 0; j < 2; j++) printf("%d ", table[i][j]);
    printf("\n%s %s %.1f %d %d %.1f %d\n", name, msg, rate, *gp, flags, zero, *first);
    *gp = 10;
    name[0] = 'G';
    printf("%d %s\n", single, name);
    srand(42);
    for (i = 0; i < 5; i++) printf("%d ", rand() % 100);
    printf("%d\n", RAND_MAX);
    return 7;
}
