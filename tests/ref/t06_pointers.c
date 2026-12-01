#include <stdio.h>
void swap(int *a, int *b) { int t = *a; *a = *b; *b = t; }
void stats(const int v[], int n, int *sum, double *avg, int *max)
{
    int i;
    *sum = 0;
    *max = v[0];
    for (i = 0; i < n; i++) {
        *sum = *sum + v[i];
        if (v[i] > *max) *max = v[i];
    }
    *avg = (double)*sum / n;
}
int len(const char *s) { const char *p = s; while (*p) p++; return p - s; }
int main(void)
{
    int x = 3, y = 9, sum, max;
    int a[5] = {4, 8, 15, 16, 23};
    int *p = a, *q = &a[4], **pp = &p;
    double avg;
    char msg[] = "pointer";
    char *c = msg;
    swap(&x, &y);
    printf("%d %d\n", x, y);
    printf("%d %d %d %d\n", *p, *(p + 2), p[3], *q);
    printf("%d %d %d\n", (int)(q - p), p < q, p == a);
    p++;
    *p = 80;
    p += 2;
    printf("%d %d %d\n", a[1], *p, **pp);
    p--;
    printf("%d\n", *p);
    stats(a, 5, &sum, &avg, &max);
    printf("%d %.2f %d\n", sum, avg, max);
    printf("%d %c %c %s\n", len(msg), *c, *(c + 3), c + 4);
    while (*c) { if (*c == 'n') *c = 'N'; c++; }
    printf("%s\n", msg);
    (*pp)++;
    (**pp)++;
    printf("%d %d\n", *p, a[3]);
    p = NULL;
    printf("%d %d\n", p == NULL, !p);
    q -= 4;
    printf("%d %d\n", *q, 2[a]);
    return 0;
}
