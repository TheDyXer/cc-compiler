#include <stdio.h>
#include <math.h>
int main(void)
{
    int i = 7, j = 2;
    double d = i / j, e = (double)i / j, g = i / 2.0;
    float f = 0.1f;
    double x = 0.1;
    printf("%.2f %.2f %.2f\n", d, e, g);
    printf("%.10f %.10f\n", f, x);
    printf("%d %d %d\n", (int)3.99, (int)-3.99, (int)(0.1 + 0.2 == 0.3));
    printf("%.3f %.3f %.3f %.3f\n", sqrt(2.0), pow(2.0, 10.0), fabs(-2.5), floor(-2.5));
    printf("%.3f %.3f %.3f\n", ceil(2.1), sin(0.0), cos(0.0));
    printf("%.4f %.4f\n", f * 3, f + f + f);
    f = f * 3;
    printf("%.10f\n", f);
    i = 2.9;
    printf("%d\n", i);
    d = 5;
    printf("%.1f\n", d);
    printf("%.2f\n", 10 / 4 + 10 / 4.0);
    printf("%.1f %.1f\n", 1e3, 2.5e-1);
    printf("%.6f\n", 1.0 / 3);
    printf("%.2f\n", (float)1 / 3);
    printf("%.2f %.2f\n", round(2.5), round(-2.5));
    printf("%.4f\n", M_PI);
    d = 2384;
    printf("%.2f %.2f\n", d / 6, (double)(2384 / 6));
    if (d > 2383.5 && d < 2384.5) printf("close\n");
    f = 16777216.0f;
    printf("%.1f %.1f\n", f + 1.0f, f + 1.0);
    return 0;
}
