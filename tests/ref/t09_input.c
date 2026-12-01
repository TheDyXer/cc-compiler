#include <stdio.h>
int main(void)
{
    int a, b, n, i, sum = 0;
    double d;
    float f;
    char c, word[20], line[40];
    printf("Two ints: ");
    n = scanf("%d %d", &a, &b);
    printf("%d %d %d\n", n, a, b);
    scanf("%lf %f", &d, &f);
    printf("%.2f %.2f\n", d, f);
    scanf(" %c", &c);
    scanf("%s", word);
    printf("%c %s\n", c, word);
    scanf("%d", &n);
    for (i = 0; i < n; i++) {
        scanf("%d", &a);
        sum += a;
    }
    printf("%d\n", sum);
    while (getchar() != '\n');
    fgets(line, 40, stdin);
    printf("[%s]\n", line);
    c = getchar();
    printf("%d\n", c);
    n = scanf("%d", &a);
    printf("%d\n", n);
    scanf("%s", word);
    printf("%s\n", word);
    n = scanf("%d", &a);
    printf("%d\n", n);
    return 0;
}
