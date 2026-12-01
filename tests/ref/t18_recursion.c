#include <stdio.h>
int sum(int n) { return n == 0 ? 0 : n + sum(n - 1); }
void hanoi(int n, char from, char to, char via, int *moves)
{
    if (n == 0) return;
    hanoi(n - 1, from, via, to, moves);
    (*moves)++;
    hanoi(n - 1, via, to, from, moves);
}
int main(void)
{
    int moves = 0;
    hanoi(10, 'A', 'C', 'B', &moves);
    printf("%d %d %d\n", sum(100), sum(600), moves);
    return 0;
}
