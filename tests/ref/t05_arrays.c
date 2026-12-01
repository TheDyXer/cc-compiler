#include <stdio.h>
#define N 5
int g[4] = {10, 20};
int total(int t[], int n) { int i, s = 0; for (i = 0; i < n; i++) s += t[i]; return s; }
void fill(int m[][3], int rows) { int i, j; for (i = 0; i < rows; i++) for (j = 0; j < 3; j++) m[i][j] = i * 3 + j; }
int main(void)
{
    int a[N] = {5, 3, 8};
    int b[] = {1, 2, 3, 4, 5, 6, 7};
    int m[2][3] = {{1, 2, 3}, {4, 5, 6}};
    int f[2][3] = {1, 2, 3, 4};
    int z[3][3];
    double d[3] = {1.5, 2.5};
    char s[10] = "abc";
    char w[] = "hello";
    int i, j;
    for (i = 0; i < N; i++) printf("%d ", a[i]);
    printf("\n%d %d\n", (int)(sizeof(b) / sizeof(b[0])), (int)sizeof(a));
    printf("%d %d %d %d\n", g[0], g[1], g[2], g[3]);
    printf("%d %d\n", total(a, N), total(b, 7));
    for (i = 0; i < 2; i++) { for (j = 0; j < 3; j++) printf("%d ", m[i][j] + f[i][j]); printf("\n"); }
    fill(z, 3);
    printf("%d %d %d\n", z[0][0], z[1][2], z[2][2]);
    printf("%.1f %.1f %.1f\n", d[0], d[1], d[2]);
    printf("%s %s %d %d %d\n", s, w, (int)sizeof(s), (int)sizeof(w), s[5]);
    a[1] += a[0] * 2;
    a[4] = a[1]--;
    printf("%d %d %d\n", a[1], a[4], a[a[2] - 8]);
    w[0] = 'J';
    w[4] = 0;
    printf("%s\n", w);
    printf("%d %d\n", (int)sizeof(m), (int)(sizeof(m) / sizeof(m[0])));
    return 0;
}
