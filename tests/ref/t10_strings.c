#include <stdio.h>
#include <string.h>
#include <ctype.h>
#include <stdlib.h>
int main(void)
{
    char a[30] = "alma", b[30], c[] = "Korte";
    int i, vowels = 0;
    strcpy(b, a);
    strcat(b, " es ");
    strcat(b, c);
    printf("%s|%d|%d\n", b, (int)strlen(b), (int)strlen(""));
    printf("%d %d %d\n", strcmp(a, "alma") == 0, strcmp(a, c) > 0, strcmp("abc", "abd") < 0);
    for (i = 0; b[i] != '\0'; i++) {
        if (strchr("aeiouAEIOU", b[i])) vowels++;
        b[i] = toupper(b[i]);
    }
    printf("%s %d\n", b, vowels);
    printf("%d %d %d %d\n", isdigit('7') != 0, isalpha('7') != 0, isspace(' ') != 0, isupper('a') != 0);
    printf("%c %c %d\n", tolower('Q'), 'a' + 2, 'z' - 'a');
    printf("%d %.2f %d\n", atoi("123abc"), atof("2.50"), abs(-9));
    for (i = strlen(c) - 1; i >= 0; i--) putchar(c[i]);
    putchar('\n');
    puts(strstr(b, "ES"));
    strncpy(a, "xyz123", 3);
    printf("%s %d\n", a, strncmp("hello", "help", 3));
    memset(b, '-', 5);
    b[5] = 0;
    puts(b);
    sprintf(b, "%d-%s", 7, "x");
    puts(b);
    return 0;
}
