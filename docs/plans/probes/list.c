#include <stdio.h>
#include <stdlib.h>
struct node { int v; struct node *next; };
int main(void)
{
    struct node *list = NULL;
    for (int i = 0; i < COUNT; i++) {
        struct node *n = malloc(sizeof *n);
        n->v = i; n->next = list; list = n;
    }
    int *q = malloc(40);
    q = NULL;
    printf("stop\n");
    list = NULL;
    printf("stop2\n");
    return q != 0;
}
