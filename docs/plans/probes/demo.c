#include <stdio.h>
#include <stdlib.h>
#include <string.h>
struct node { int v; struct node *next; };
struct node *push(struct node *h, int v)
{
    struct node *n = malloc(sizeof *n);
    n->v = v; n->next = h;
    return n;
}
int twice(int x) { return 2 * x; }
int g = 5;
int main(void)
{
    int a[4] = {1, 2, 3, 4};
    int *p = &a[2];
    int (*fp)(int) = twice;
    char *s = strdup("hello");
    struct node *list = NULL;
    for (int i = 0; i < 3; i++)
        list = push(list, i);
    int *q = malloc(100);
    q = &g;
    free(s);
    printf("%d %d %d\n", *p, fp(3), *q);
    return 0;
}
