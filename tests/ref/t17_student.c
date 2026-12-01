#include <stdio.h>
#include <stdlib.h>
#include <stdbool.h>
#define MAX 100

/* the way school programs are often written: no return type, Hungarian text, a menu loop */
float atlag(int t[], int n)
{
    int i, ossz = 0;
    for (i = 0; i < n; i++)
        ossz = ossz + t[i];
    return (float)ossz / n;
}

int legnagyobb(int t[], int n)
{
    int i, max = t[0];
    for (i = 1; i < n; i++)
        if (t[i] > max)
            max = t[i];
    return max;
}

main()
{
    int szamok[MAX], n, i, valasztas;
    bool kesz = false;
    printf("Hány szám lesz? ");
    scanf("%d", &n);
    for (i = 0; i < n; i++)
    {
        printf("%d. szám: ", i + 1);
        scanf("%d", &szamok[i]);
    }
    while (!kesz)
    {
        printf("\n1 - átlag\n2 - legnagyobb\n0 - kilépés\nVálasztás: ");
        if (scanf("%d", &valasztas) != 1)
            break;
        switch (valasztas)
        {
        case 1:
            printf("Átlag: %.2f\n", atlag(szamok, n));
            break;
        case 2:
            printf("Legnagyobb: %d\n", legnagyobb(szamok, n));
            break;
        case 0:
            kesz = true;
            break;
        default:
            printf("Nincs ilyen menüpont!\n");
        }
    }
    printf("Viszlát! %5.1f%% | %-6s| %3d|\n", 12.345, "ok", 7);
    return 0;
}
