// The programs behind "Examples", in the order of its list; those of one group stand together. The first one is what a first visit opens with.
// `lite: false` marks the ones the fallback interpreter cannot run (malloc, files).
const r = String.raw;

export const EXAMPLES = [
  {
    id: "hello", group: "Basics", title: "Hello, world", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

int square(int n)
{
    return n * n;
}

int main(void)
{
    printf("Hello, world!\n");

    for (int i = 1; i <= 5; i++)
    {
        printf("%d squared is %d\n", i, square(i));
    }

    return 0;
}
` }],
  },
  {
    id: "input", group: "Basics", title: "Keyboard input", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

int main(void)
{
    char name[40];
    int count;
    double sum = 0;

    printf("Your name: ");
    scanf("%39s", name);

    printf("How many numbers, %s? ", name);
    scanf("%d", &count);

    for (int i = 1; i <= count; i++)
    {
        double x;
        printf("Number %d: ", i);
        scanf("%lf", &x);
        sum += x;
    }

    if (count > 0)
    {
        printf("Average: %.2f\n", sum / count);
    }

    return 0;
}
` }],
  },
  {
    id: "menu", group: "Basics", title: "Menu calculator (switch)", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

int main(void)
{
    int choice;

    do
    {
        printf("1 add   2 subtract   3 multiply   4 divide   0 quit\n");
        printf("Your choice: ");

        if (scanf("%d", &choice) != 1 || choice == 0)
        {
            break;
        }

        double a, b;
        printf("Two numbers: ");

        if (scanf("%lf %lf", &a, &b) != 2)
        {
            break;
        }

        switch (choice)
        {
        case 1:
            printf("%g + %g = %g\n", a, b, a + b);
            break;
        case 2:
            printf("%g - %g = %g\n", a, b, a - b);
            break;
        case 3:
            printf("%g * %g = %g\n", a, b, a * b);
            break;
        case 4:
            if (b == 0)
            {
                printf("Nothing can be divided by zero.\n");
            }
            else
            {
                printf("%g / %g = %g\n", a, b, a / b);
            }
            break;
        default:
            printf("There is no choice %d.\n", choice);
        }
    } while (1);

    printf("Bye!\n");

    return 0;
}
` }],
  },
  {
    id: "primes", group: "Basics", title: "Prime numbers (loops)", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

/* 1 if n is a prime number, 0 if not */
int is_prime(int n)
{
    if (n < 2)
    {
        return 0;
    }

    for (int d = 2; d * d <= n; d++)
    {
        if (n % d == 0)
        {
            return 0;
        }
    }

    return 1;
}

int main(void)
{
    int count = 0;

    for (int n = 1; n <= 50; n++)
    {
        if (is_prime(n))
        {
            printf("%d ", n);
            count++;
        }
    }

    printf("\n%d prime numbers up to 50\n", count);

    return 0;
}
` }],
  },
  {
    id: "sort", group: "Basics", title: "Bubble sort (arrays)", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

/* Press Visualize and drag the slider to see every swap. */

void print(const int t[], int n)
{
    for (int i = 0; i < n; i++)
    {
        printf("%3d", t[i]);
    }

    printf("\n");
}

void sort(int t[], int n)
{
    for (int last = n - 1; last > 0; last--)
    {
        for (int i = 0; i < last; i++)
        {
            if (t[i] > t[i + 1])
            {
                int tmp = t[i];
                t[i] = t[i + 1];
                t[i + 1] = tmp;
            }
        }

        print(t, n);
    }
}

int main(void)
{
    int numbers[] = { 42, 7, 19, 3, 25, 11 };
    int n = sizeof numbers / sizeof numbers[0];

    print(numbers, n);
    sort(numbers, n);

    return 0;
}
` }],
  },
  {
    id: "text", group: "Basics", title: "Letters and palindromes (text)", lite: true,
    files: [{ name: "main.c", text: r`#include <ctype.h>
#include <stdio.h>
#include <string.h>

/* 1 if the text reads the same from both ends; only letters and digits count */
int is_palindrome(const char *s)
{
    int left = 0, right = (int)strlen(s) - 1;

    while (left < right)
    {
        if (!isalnum((unsigned char)s[left]))
        {
            left++;
        }
        else if (!isalnum((unsigned char)s[right]))
        {
            right--;
        }
        else if (tolower((unsigned char)s[left]) != tolower((unsigned char)s[right]))
        {
            return 0;
        }
        else
        {
            left++;
            right--;
        }
    }

    return 1;
}

int main(void)
{
    char line[100];
    int letters = 0, vowels = 0;

    printf("Type a line: ");

    if (fgets(line, sizeof line, stdin) == NULL)
    {
        return 1;
    }

    for (int i = 0; line[i] != '\0'; i++)
    {
        char c = (char)tolower((unsigned char)line[i]);

        if (isalpha((unsigned char)c))
        {
            letters++;

            if (strchr("aeiou", c) != NULL)
            {
                vowels++;
            }
        }
    }

    printf("%d letters, %d of them vowels\n", letters, vowels);
    printf("Palindrome: %s\n", is_palindrome(line) ? "yes" : "no");

    return 0;
}
` }],
  },
  {
    id: "matrix", group: "Basics", title: "Matrix (2D array)", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

#define ROWS 3
#define COLS 4

int main(void)
{
    int m[ROWS][COLS] = {
        { 3, 8, 1, 6 },
        { 5, 2, 9, 4 },
        { 7, 0, 2, 8 },
    };
    int col_sum[COLS] = { 0 };

    for (int r = 0; r < ROWS; r++)
    {
        int row_sum = 0;

        for (int c = 0; c < COLS; c++)
        {
            printf("%4d", m[r][c]);
            row_sum += m[r][c];
            col_sum[c] += m[r][c];
        }

        printf("  | %d\n", row_sum);
    }

    for (int c = 0; c < COLS; c++)
    {
        printf("----");
    }

    printf("\n");

    for (int c = 0; c < COLS; c++)
    {
        printf("%4d", col_sum[c]);
    }

    printf("\n");

    return 0;
}
` }],
  },
  {
    id: "guess", group: "Basics", title: "Number guessing game", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>
#include <stdlib.h>
#include <time.h>

int main(void)
{
    srand((unsigned)time(NULL));

    int secret = rand() % 100 + 1;
    int guess = 0, tries = 0;

    printf("I thought of a number from 1 to 100.\n");

    while (guess != secret)
    {
        printf("Your guess: ");

        if (scanf("%d", &guess) != 1)
        {
            printf("That is not a number. It was %d.\n", secret);
            return 1;
        }

        tries++;

        if (guess < secret)
        {
            printf("Too low.\n");
        }
        else if (guess > secret)
        {
            printf("Too high.\n");
        }
    }

    printf("Correct! You needed %d tries.\n", tries);

    return 0;
}
` }],
  },
  {
    id: "swap", group: "Pointers, data and files", title: "Swap two numbers (pointers)", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

/* a and b are copies: the variables of main do not change */
void swap_copies(int a, int b)
{
    int tmp = a;
    a = b;
    b = tmp;
    printf("inside swap_copies: a = %d, b = %d\n", a, b);
}

/* a and b are addresses: *a and *b are the variables of main */
void swap(int *a, int *b)
{
    int tmp = *a;
    *a = *b;
    *b = tmp;
}

int main(void)
{
    int x = 1, y = 2;

    swap_copies(x, y);
    printf("after swap_copies:  x = %d, y = %d\n", x, y);

    swap(&x, &y);
    printf("after swap:         x = %d, y = %d\n", x, y);

    return 0;
}
` }],
  },
  {
    id: "hanoi", group: "Pointers, data and files", title: "Towers of Hanoi (recursion)", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

/* Moves n discs from one peg to another and returns the number of moves.
   Set a breakpoint in it and watch the Call stack grow. */
int hanoi(int n, char from, char to, char spare)
{
    if (n == 0)
    {
        return 0;
    }

    int moves = hanoi(n - 1, from, spare, to);

    printf("disc %d: %c -> %c\n", n, from, to);
    moves++;

    return moves + hanoi(n - 1, spare, to, from);
}

int main(void)
{
    int moves = hanoi(3, 'A', 'C', 'B');

    printf("%d moves\n", moves);

    return 0;
}
` }],
  },
  {
    id: "table", group: "Pointers, data and files", title: "Table of structs (qsort)", lite: false,
    files: [{ name: "main.c", text: r`#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct city
{
    char name[16];
    int people;
    double area;
};

/* most people first; cities of the same size by name */
int by_people(const void *p, const void *q)
{
    const struct city *a = p, *b = q;

    if (a->people != b->people)
    {
        return a->people < b->people ? 1 : -1;
    }

    return strcmp(a->name, b->name);
}

int main(void)
{
    struct city cities[] = {
        { "Millford", 48000, 31.5 },
        { "Oakport", 125000, 80.0 },
        { "Ashby", 9000, 12.0 },
        { "Redhill", 48000, 24.0 },
    };
    int n = sizeof cities / sizeof cities[0];

    qsort(cities, n, sizeof cities[0], by_people);

    printf("%-10s %8s %10s\n", "city", "people", "per km2");

    for (int i = 0; i < n; i++)
    {
        printf("%-10s %8d %10.1f\n", cities[i].name, cities[i].people, cities[i].people / cities[i].area);
    }

    return 0;
}
` }],
  },
  {
    id: "list", group: "Pointers, data and files", title: "Structs, pointers and malloc", lite: false,
    files: [{ name: "main.c", text: r`#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct item
{
    char name[16];
    int price;
    struct item *next;
};

/* puts a new item at the front of the list and returns the new front */
struct item *push(struct item *head, const char *name, int price)
{
    struct item *it = malloc(sizeof *it);

    if (it == NULL)
    {
        return head;
    }

    strncpy(it->name, name, sizeof it->name - 1);
    it->name[sizeof it->name - 1] = '\0';
    it->price = price;
    it->next = head;

    return it;
}

int main(void)
{
    struct item *list = NULL;
    int total = 0;

    list = push(list, "bread", 120);
    list = push(list, "milk", 150);
    list = push(list, "coffee", 890);

    for (struct item *p = list; p != NULL; p = p->next)
    {
        printf("%-8s %4d\n", p->name, p->price);
        total += p->price;
    }

    printf("%-8s %4d\n", "total", total);

    while (list != NULL)
    {
        struct item *next = list->next;
        free(list);
        list = next;
    }

    return 0;
}
` }],
  },
  {
    id: "grow", group: "Pointers, data and files", title: "Growing array (realloc)", lite: false,
    files: [{ name: "main.c", text: r`#include <stdio.h>
#include <stdlib.h>

struct array
{
    int *data;
    int count;
    int room;
};

/* adds a number at the end; 1 if it worked, 0 if there is no memory left */
int add(struct array *a, int value)
{
    if (a->count == a->room)
    {
        int room = a->room == 0 ? 2 : a->room * 2;
        int *data = realloc(a->data, room * sizeof *data);

        if (data == NULL)
        {
            return 0;
        }

        a->data = data;
        a->room = room;
        printf("room for %d numbers\n", room);
    }

    a->data[a->count++] = value;

    return 1;
}

int main(void)
{
    struct array squares = { NULL, 0, 0 };

    for (int i = 1; i <= 10; i++)
    {
        if (!add(&squares, i * i))
        {
            printf("out of memory\n");
            free(squares.data);
            return 1;
        }
    }

    for (int i = 0; i < squares.count; i++)
    {
        printf("%d ", squares.data[i]);
    }

    printf("\n");
    free(squares.data);

    return 0;
}
` }],
  },
  {
    id: "tree", group: "Pointers, data and files", title: "Binary search tree", lite: false,
    files: [{ name: "main.c", text: r`#include <stdio.h>
#include <stdlib.h>

struct node
{
    int value;
    struct node *left, *right;
};

/* Puts a value into the tree and returns the tree's root.
   Stop in print() and open Pointers to see the tree. */
struct node *insert(struct node *root, int value)
{
    if (root == NULL)
    {
        struct node *n = malloc(sizeof *n);

        if (n == NULL)
        {
            printf("out of memory\n");
            exit(1);
        }

        n->value = value;
        n->left = n->right = NULL;

        return n;
    }

    if (value < root->value)
    {
        root->left = insert(root->left, value);
    }
    else if (value > root->value)
    {
        root->right = insert(root->right, value);
    }

    return root;
}

void print(const struct node *root)
{
    if (root != NULL)
    {
        print(root->left);
        printf("%d ", root->value);
        print(root->right);
    }
}

int height(const struct node *root)
{
    if (root == NULL)
    {
        return 0;
    }

    int left = height(root->left), right = height(root->right);

    return 1 + (left > right ? left : right);
}

void free_tree(struct node *root)
{
    if (root != NULL)
    {
        free_tree(root->left);
        free_tree(root->right);
        free(root);
    }
}

int main(void)
{
    int values[] = { 50, 30, 70, 20, 40, 60, 80, 65 };
    int n = sizeof values / sizeof values[0];
    struct node *root = NULL;

    for (int i = 0; i < n; i++)
    {
        root = insert(root, values[i]);
    }

    print(root);
    printf("\nheight %d\n", height(root));
    free_tree(root);

    return 0;
}
` }],
  },
  {
    id: "file", group: "Pointers, data and files", title: "Writing and reading a file", lite: false,
    files: [{ name: "main.c", text: r`#include <stdio.h>

int main(void)
{
    FILE *f = fopen("notes.txt", "w");

    if (f == NULL)
    {
        perror("notes.txt");
        return 1;
    }

    for (int i = 1; i <= 3; i++)
    {
        fprintf(f, "line %d\n", i);
    }

    fclose(f);

    char line[80];
    int count = 0;

    f = fopen("notes.txt", "r");

    while (f != NULL && fgets(line, sizeof line, f) != NULL)
    {
        printf("read back: %s", line);
        count++;
    }

    if (f != NULL)
    {
        fclose(f);
    }

    printf("%d lines\n", count);

    return 0;
}
` }],
  },
  {
    id: "bug", group: "Debugger practice", title: "Find the bug", lite: true,
    files: [
      { name: "main.c", text: r`#include <stdio.h>
#include "week.h"

/* One week of noon temperatures. The right answers:
   warmest 24, coldest 11, average 17.57.
   The program prints something else. Find the two bugs with the debugger:
   click a line number in week.c, press Debug, then step with Next line. */

int main(void)
{
    int temps[DAYS] = { 14, 17, 21, 24, 19, 11, 17 };

    printf("Warmest: %d\n", warmest(temps, DAYS));
    printf("Coldest: %d\n", coldest(temps, DAYS));
    printf("Average: %.2f\n", average(temps, DAYS));

    return 0;
}
` },
      { name: "week.c", text: r`#include "week.h"

int warmest(const int t[], int n)
{
    int best = t[0];

    for (int i = 1; i < n; i++)
    {
        if (t[i] > best)
        {
            best = t[i];
        }
    }

    return best;
}

int coldest(const int t[], int n)
{
    int best = t[0];

    for (int i = 1; i < n - 2; i++)
    {
        if (t[i] < best)
        {
            best = t[i];
        }
    }

    return best;
}

double average(const int t[], int n)
{
    int sum = 0;

    for (int i = 0; i < n; i++)
    {
        sum += t[i];
    }

    return sum / n;
}
` },
      { name: "week.h", text: r`#ifndef WEEK_H
#define WEEK_H

#define DAYS 7

int warmest(const int t[], int n);
int coldest(const int t[], int n);
double average(const int t[], int n);

#endif
` },
    ],
  },
  {
    id: "endless", group: "Debugger practice", title: "Find the endless loop", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>

/* Adds the odd numbers from 1 to 10. The right answer: 25.
   The program prints a first line and then never ends (press Stop).
   Find out why: click the line number of the while, press Debug,
   then step with Next line and watch i. */

int main(void)
{
    int i = 1, sum = 0;

    printf("Adding...\n");

    while (i <= 10)
    {
        if (i % 2 == 0)
        {
            continue;
        }

        sum += i;
        i++;
    }

    printf("Sum: %d\n", sum);

    return 0;
}
` }],
  },
  {
    id: "crash", group: "Debugger practice", title: "Find the crash", lite: true,
    files: [{ name: "main.c", text: r`#include <stdio.h>
#include <string.h>

/* Prints the ages of three people. One of them is not in the table:
   the program should say so, but it crashes. Press Debug: it stops
   where it crashes. Look at p in Watches and at the Call stack. */

struct person
{
    const char *name;
    int age;
};

const struct person *find(const struct person *table, int n, const char *name)
{
    for (int i = 0; i < n; i++)
    {
        if (strcmp(table[i].name, name) == 0)
        {
            return &table[i];
        }
    }

    return NULL;
}

void print_age(const struct person *table, int n, const char *name)
{
    const struct person *p = find(table, n, name);

    printf("%s is %d\n", name, p->age);
}

int main(void)
{
    struct person table[] = { { "Anna", 17 }, { "Ben", 16 }, { "Cleo", 18 } };

    print_age(table, 3, "Anna");
    print_age(table, 3, "Dora");
    print_age(table, 3, "Cleo");

    return 0;
}
` }],
  },
  {
    id: "leak", group: "Debugger practice", title: "Find the memory that is not freed", lite: false,
    files: [{ name: "main.c", text: r`#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Prints <<<hello>>> and is right, but does not free all of its memory.
   Open Resources, tick Track memory and press Run. Which line got the
   blocks that are left, and where does main lose the pointers to them? */

/* returns a new string: the text between two brackets */
char *wrap(const char *text)
{
    char *s = malloc(strlen(text) + 3);

    if (s == NULL)
    {
        printf("out of memory\n");
        exit(1);
    }

    sprintf(s, "<%s>", text);

    return s;
}

int main(void)
{
    char *text = wrap("hello");

    for (int i = 0; i < 2; i++)
    {
        text = wrap(text);
    }

    printf("%s\n", text);
    free(text);

    return 0;
}
` }],
  },
];

// the programs of the C++ page
export const CPP_EXAMPLES = [
  {
    id: "hello", group: "Basics", title: "Hello, world",
    files: [{ name: "main.cpp", text: r`#include <iostream>

int square(int n)
{
    return n * n;
}

int main()
{
    std::cout << "Hello, world!" << std::endl;

    for (int i = 1; i <= 5; i++)
    {
        std::cout << i << " squared is " << square(i) << std::endl;
    }

    return 0;
}
` }],
  },
  {
    id: "input", group: "Basics", title: "Keyboard input",
    files: [{ name: "main.cpp", text: r`#include <iostream>
#include <string>
#include <vector>

int main()
{
    std::string name;
    std::cout << "Your name: ";
    std::cin >> name;

    int count;
    std::cout << "How many numbers, " << name << "? ";
    std::cin >> count;

    std::vector<double> numbers;
    for (int i = 1; i <= count; i++)
    {
        double x;
        std::cout << "Number " << i << ": ";
        std::cin >> x;
        numbers.push_back(x);
    }

    double sum = 0;
    for (double x : numbers)
    {
        sum += x;
    }
    if (!numbers.empty())
    {
        std::cout << "Average: " << sum / numbers.size() << std::endl;
    }

    return 0;
}
` }],
  },
  {
    id: "refs", group: "Basics", title: "References",
    files: [{ name: "main.cpp", text: r`#include <iostream>
#include <string>

// a and b are copies: the variables of main do not change
void swapCopies(int a, int b)
{
    int tmp = a;
    a = b;
    b = tmp;
    std::cout << "inside swapCopies: a = " << a << ", b = " << b << std::endl;
}

// a and b are other names for the variables of main
void swapRefs(int &a, int &b)
{
    int tmp = a;
    a = b;
    b = tmp;
}

// a const reference: no copy of the text is made, and it cannot be changed
int countSpaces(const std::string &text)
{
    int count = 0;

    for (char c : text)
    {
        if (c == ' ')
        {
            count++;
        }
    }

    return count;
}

int main()
{
    int x = 1, y = 2;

    swapCopies(x, y);
    std::cout << "after swapCopies:  x = " << x << ", y = " << y << std::endl;

    swapRefs(x, y);
    std::cout << "after swapRefs:    x = " << x << ", y = " << y << std::endl;

    std::cout << countSpaces("one two three") << " spaces" << std::endl;

    return 0;
}
` }],
  },
  {
    id: "shapes", group: "Classes", title: "Classes in several files",
    files: [{ name: "main.cpp", text: r`#include <iostream>
#include "shape.h"

int main()
{
    Shape *shapes[] = {new Circle(1.0), new Rectangle(2.0, 3.5)};
    double total = 0;

    for (Shape *s : shapes)
    {
        std::cout << s->name() << ": " << s->area() << std::endl;
        total += s->area();
    }
    std::cout << "Together: " << total << std::endl;

    for (Shape *s : shapes)
    {
        delete s;
    }

    return 0;
}
` }, { name: "shape.h", text: r`#ifndef SHAPE_H
#define SHAPE_H

#include <string>

class Shape
{
public:
    virtual ~Shape() {}
    virtual std::string name() const = 0;
    virtual double area() const = 0;
};

class Circle : public Shape
{
public:
    Circle(double radius);
    std::string name() const override;
    double area() const override;

private:
    double radius;
};

class Rectangle : public Shape
{
public:
    Rectangle(double width, double height);
    std::string name() const override;
    double area() const override;

private:
    double width, height;
};

#endif
` }, { name: "shape.cpp", text: r`#include "shape.h"

Circle::Circle(double radius) : radius(radius)
{
}

std::string Circle::name() const
{
    return "Circle";
}

double Circle::area() const
{
    return 3.14159 * radius * radius;
}

Rectangle::Rectangle(double width, double height) : width(width), height(height)
{
}

std::string Rectangle::name() const
{
    return "Rectangle";
}

double Rectangle::area() const
{
    return width * height;
}
` }],
  },
  {
    id: "fraction", group: "Classes", title: "Fractions (operators)",
    files: [{ name: "main.cpp", text: r`#include <iostream>

class Fraction
{
public:
    Fraction(int top, int bottom = 1) : top(top), bottom(bottom)
    {
        int d = divisor(top, bottom);

        if (d != 0)
        {
            this->top /= d;
            this->bottom /= d;
        }
    }

    Fraction operator+(const Fraction &f) const
    {
        return Fraction(top * f.bottom + f.top * bottom, bottom * f.bottom);
    }

    Fraction operator*(const Fraction &f) const
    {
        return Fraction(top * f.top, bottom * f.bottom);
    }

    bool operator==(const Fraction &f) const
    {
        return top * f.bottom == f.top * bottom;
    }

    friend std::ostream &operator<<(std::ostream &out, const Fraction &f)
    {
        return out << f.top << "/" << f.bottom;
    }

private:
    int top, bottom;

    // the greatest number that divides both
    static int divisor(int a, int b)
    {
        return b == 0 ? a : divisor(b, a % b);
    }
};

int main()
{
    Fraction half(1, 2), third(1, 3);

    std::cout << half << " + " << third << " = " << half + third << std::endl;
    std::cout << half << " * " << third << " = " << half * third << std::endl;
    std::cout << half << " + " << 1 << " = " << half + 1 << std::endl;

    if (Fraction(2, 4) == half)
    {
        std::cout << "2/4 is the same as " << half << std::endl;
    }

    return 0;
}
` }],
  },
  {
    id: "stack", group: "Classes", title: "Stack for any type (template)",
    files: [{ name: "main.cpp", text: r`#include <iostream>
#include <string>
#include "stack.h"

int main()
{
    Stack<int> numbers;

    for (int i = 1; i <= 5; i++)
    {
        numbers.push(i * i);
    }

    while (!numbers.empty())
    {
        std::cout << numbers.pop() << " ";
    }
    std::cout << std::endl;

    Stack<std::string> words;
    words.push("world");
    words.push("hello");
    std::cout << words.pop() << " " << words.pop() << std::endl;

    return 0;
}
` }, { name: "stack.h", text: r`#ifndef STACK_H
#define STACK_H

#include <vector>

template <typename T>
class Stack
{
public:
    void push(const T &item)
    {
        items.push_back(item);
    }

    // only for a stack that is not empty
    T pop()
    {
        T top = items.back();
        items.pop_back();
        return top;
    }

    bool empty() const
    {
        return items.empty();
    }

private:
    std::vector<T> items;
};

#endif
` }],
  },
  {
    id: "words", group: "Standard library", title: "Count words (vector, map, sort)",
    files: [{ name: "main.cpp", text: r`#include <algorithm>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Entry
{
    std::string word;
    int count;
};

bool more(const Entry &a, const Entry &b)
{
    return a.count != b.count ? a.count > b.count : a.word < b.word;
}

int main()
{
    std::istringstream text("the cat and the dog and the bird");
    std::map<std::string, int> counts;
    std::string word;

    while (text >> word)
    {
        counts[word]++;
    }

    std::vector<Entry> list;
    for (const auto &c : counts)
    {
        list.push_back({c.first, c.second});
    }
    std::sort(list.begin(), list.end(), more);

    for (const Entry &e : list)
    {
        std::cout << e.word << ": " << e.count << std::endl;
    }

    return 0;
}
` }],
  },
  {
    id: "unique", group: "Standard library", title: "Memory that frees itself (unique_ptr)",
    files: [{ name: "main.cpp", text: r`#include <iostream>
#include <memory>
#include <string>

class Box
{
public:
    Box(const std::string &name) : name(name)
    {
        std::cout << name << " is made" << std::endl;
    }

    ~Box()
    {
        std::cout << name << " is gone" << std::endl;
    }

    const std::string name;
};

int main()
{
    std::unique_ptr<Box> kept;

    {
        auto first = std::make_unique<Box>("first box");
        auto second = std::make_unique<Box>("second box");

        kept = std::move(second);
        std::cout << "the block ends" << std::endl;
    }

    std::cout << "still here: " << kept->name << std::endl;

    return 0;
}
` }],
  },
  {
    id: "errors", group: "Standard library", title: "Exceptions (try and catch)",
    files: [{ name: "main.cpp", text: r`#include <iostream>
#include <stdexcept>
#include <string>

double divide(double a, double b)
{
    if (b == 0)
    {
        throw std::invalid_argument("division by zero");
    }

    return a / b;
}

void show(const std::string &a, const std::string &b)
{
    try
    {
        std::cout << a << " / " << b << " = ";
        std::cout << divide(std::stod(a), std::stod(b)) << std::endl;
    }
    catch (const std::exception &e)
    {
        std::cout << "error: " << e.what() << std::endl;
    }
}

int main()
{
    show("7", "2");
    show("7", "0");
    show("7", "two");

    return 0;
}
` }],
  },
  {
    id: "file", group: "Standard library", title: "Writing and reading a file",
    files: [{ name: "main.cpp", text: r`#include <fstream>
#include <iostream>
#include <string>

int main()
{
    std::ofstream out("notes.txt");

    if (!out)
    {
        std::cout << "notes.txt cannot be written" << std::endl;
        return 1;
    }

    for (int i = 1; i <= 3; i++)
    {
        out << "line " << i << std::endl;
    }
    out.close();

    std::ifstream in("notes.txt");
    std::string line;
    int count = 0;

    while (std::getline(in, line))
    {
        std::cout << "read back: " << line << std::endl;
        count++;
    }

    std::cout << count << " lines" << std::endl;

    return 0;
}
` }],
  },
];
