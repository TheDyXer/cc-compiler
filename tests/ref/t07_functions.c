#include <stdio.h>
int counter = 0;
static int hidden = 7;
int fact(int n);
int fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
int gcd(int a, int b) { while (b) { int t = a % b; a = b; b = t; } return a; }
void bump(void) { static int calls = 0; calls++; counter += calls; }
double half(int n) { return n / 2.0; }
int trunc_it(double d) { return d; }
char next(char c) { return c + 1; }
void show(int n) { if (n == 0) return; printf("%d ", n); show(n - 1); }
int is_even(int n);
int is_odd(int n) { return n == 0 ? 0 : is_even(n - 1); }
int is_even(int n) { return n == 0 ? 1 : is_odd(n - 1); }
int main(void)
{
    printf("%d %d %d\n", fact(5), fact(10), fib(15));
    printf("%d %d\n", gcd(48, 18), gcd(17, 5));
    bump();
    bump();
    bump();
    printf("%d %d\n", counter, hidden);
    printf("%.1f %d %c\n", half(7), trunc_it(9.99), next('a'));
    show(5);
    printf("\n");
    printf("%d %d\n", is_even(10), is_odd(7));
    printf("%.2f\n", half(fact(3)) + trunc_it(2.5));
    return 0;
}
int fact(int n) { if (n <= 1) return 1; return n * fact(n - 1); }
