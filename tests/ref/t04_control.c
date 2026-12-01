#include <stdio.h>
int main(void)
{
    int i, j, n = 0, sum = 0;
    for (i = 1; i <= 10; i++) {
        if (i % 2 == 0) continue;
        if (i > 7) break;
        sum += i;
    }
    printf("sum=%d i=%d\n", sum, i);
    i = 0;
    while (i < 5) i++;
    printf("i=%d\n", i);
    i = 10;
    do { i -= 3; n++; } while (i > 0);
    printf("i=%d n=%d\n", i, n);
    for (i = 0; i < 3; i++)
        for (j = 0; j < 3; j++) {
            if (j == 2) break;
            printf("%d%d ", i, j);
        }
    printf("\n");
    for (i = 0; i < 6; i++) {
        switch (i) {
        case 0: printf("zero "); break;
        case 1:
        case 2: printf("small "); break;
        case 3: printf("three ");
        case 4: printf("fall "); break;
        default: printf("other ");
        }
    }
    printf("\n");
    n = 15;
    if (n > 20) printf("big\n");
    else if (n > 10) printf("medium\n");
    else printf("small\n");
    printf("%s %d\n", n % 2 ? "odd" : "even", n > 10 ? n > 12 ? 3 : 2 : 1);
    i = 0; j = 0;
    if (i++ && j++) n = 1;
    if (i++ || j++) n = 2;
    printf("%d %d %d\n", i, j, n);
    for (i = 0, j = 10; i < j; i += 3, j -= 3) printf("%d-%d ", i, j);
    printf("\n");
    i = 5;
    while (1) { if (--i == 2) break; }
    printf("%d\n", i);
    for (;;) { i++; if (i >= 4) break; }
    printf("%d\n", i);
    switch (i) { default: printf("def\n"); case 9: printf("nine\n"); }
    for (i = 0; i < 4; i++) {
        switch (i % 2) { case 0: continue; }
        printf("odd%d ", i);
    }
    printf("\n");
    return 0;
}
