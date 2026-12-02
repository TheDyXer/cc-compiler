/* The heap tracker as a probe: every malloc/free of the program goes into a shared file mapping that survives a crash
   and can be read from outside while the program is paused. Link with -Wl,--wrap=malloc,... The real one needs an
   atomic counter and more functions (see the plan). */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <fcntl.h>
#include <unistd.h>
#include <sys/mman.h>
#define CAP 200000
struct ev { uint64_t op, addr, size, pc; };
struct log { uint64_t n, base; struct ev e[CAP]; };
static struct log *L;
extern char __executable_start;
__attribute__((constructor)) static void init(void) {
  setvbuf(stdout, 0, _IONBF, 0);
  int fd = open("/tmp/.cc-heap", O_RDWR | O_CREAT | O_TRUNC, 0600);
  if (fd < 0 || ftruncate(fd, sizeof(struct log))) return;
  L = mmap(0, sizeof(struct log), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0); close(fd);
  if (L == MAP_FAILED) { L = 0; return; }
  L->base = (uint64_t)&__executable_start;
}
static void put(int op, void *a, size_t s, void *pc) { if (!L) return; uint64_t i = L->n++; if (i < CAP) L->e[i] = (struct ev){op, (uint64_t)a, s, (uint64_t)pc}; }
void *__real_malloc(size_t); void *__real_calloc(size_t, size_t); void *__real_realloc(void *, size_t); void __real_free(void *); char *__real_strdup(const char *);
#define PC __builtin_return_address(0)
void *__wrap_malloc(size_t n) { void *p = __real_malloc(n); put(1, p, n, PC); return p; }
void *__wrap_calloc(size_t a, size_t b) { void *p = __real_calloc(a, b); put(1, p, a * b, PC); return p; }
void *__wrap_realloc(void *q, size_t n) { void *p = __real_realloc(q, n); if (p) { if (q) put(2, q, 0, PC); put(1, p, n, PC); } return p; }
void __wrap_free(void *p) { put(2, p, 0, PC); __real_free(p); }
char *__wrap_strdup(const char *s) { char *p = __real_strdup(s); put(1, p, p ? strlen(p) + 1 : 0, PC); return p; }
