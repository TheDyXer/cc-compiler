#include <stdio.h>
int x = 1;
void f(void) { printf("%d ", x); x++; }
int main(void)
{
    int x = 10;
    {
        int x = 20;
        x++;
        printf("%d ", x);
    }
    printf("%d ", x);
    f();
    f();
    for (int i = 0; i < 2; i++) { int x = i * 100; printf("%d ", x); }
    for (int i = 5; i < 6; i++) printf("%d ", i);
    printf("\n");
    return 0;
}
