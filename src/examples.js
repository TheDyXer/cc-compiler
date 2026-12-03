// The programs behind "Examples". The first one is what a first visit opens with.
// `lite: false` marks the ones the fallback interpreter cannot run (malloc, files).
const r = String.raw;

export const EXAMPLES = [
  {
    id: "hello", title: "Hello, world", lite: true,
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
    id: "input", title: "Keyboard input", lite: true,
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
    id: "bug", title: "Find the bug (debugger practice)", lite: true,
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
    id: "list", title: "Structs, pointers and malloc", lite: false,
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
    id: "file", title: "Writing and reading a file", lite: false,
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
];

// the programs of the C++ page
export const CPP_EXAMPLES = [
  {
    id: "hello", title: "Hello, world",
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
    id: "input", title: "Keyboard input",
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
    id: "words", title: "Count words (vector, map, sort)",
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
    id: "shapes", title: "Classes in several files",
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
];
