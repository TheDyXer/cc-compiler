#include <stdio.h>
#include <stdlib.h>
void quit(int n) { printf("bye\n"); exit(n + 1); }
int main(void)
{
    printf("start\n");
    quit(2);
    printf("never\n");
    return 0;
}
