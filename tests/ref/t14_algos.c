#include <stdio.h>
#include <string.h>
#define N 8
void sort(int t[], int n)
{
    int i, j, tmp;
    for (i = 0; i < n - 1; i++)
        for (j = 0; j < n - 1 - i; j++)
            if (t[j] > t[j + 1]) { tmp = t[j]; t[j] = t[j + 1]; t[j + 1] = tmp; }
}
int find(const int t[], int n, int key)
{
    int lo = 0, hi = n - 1;
    while (lo <= hi) {
        int mid = (lo + hi) / 2;
        if (t[mid] == key) return mid;
        if (t[mid] < key) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
}
int is_prime(int n) { int i; if (n < 2) return 0; for (i = 2; i * i <= n; i++) if (n % i == 0) return 0; return 1; }
void reverse(char *s) { int i = 0, j = strlen(s) - 1; while (i < j) { char c = s[i]; s[i++] = s[j]; s[j--] = c; } }
int main(void)
{
    int t[N] = {42, 7, 19, 3, 88, 61, 7, 25};
    int a[2][2] = {{1, 2}, {3, 4}}, b[2][2] = {{5, 6}, {7, 8}}, c[2][2];
    char word[] = "debugger";
    int i, j, k, n, digits = 0;
    double avg = 0;
    sort(t, N);
    for (i = 0; i < N; i++) { printf("%d ", t[i]); avg += t[i]; }
    printf("\n%.3f %d %d\n", avg / N, find(t, N, 61), find(t, N, 5));
    for (i = 0, n = 0; n < 10; i++) if (is_prime(i)) { printf("%d ", i); n++; }
    printf("\n");
    reverse(word);
    printf("%s\n", word);
    for (i = 0; i < 2; i++) for (j = 0; j < 2; j++) { c[i][j] = 0; for (k = 0; k < 2; k++) c[i][j] += a[i][k] * b[k][j]; }
    printf("%d %d %d %d\n", c[0][0], c[0][1], c[1][0], c[1][1]);
    for (n = 90417; n > 0; n /= 10) digits += n % 10;
    printf("%d\n", digits);
    for (i = 1; i <= 4; i++) { for (j = 0; j < i; j++) printf("*"); printf("\n"); }
    return 0;
}
