// Linux measurement wrapper: one foreground child, independent peak RSS.
#define _DEFAULT_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>
#include <sys/resource.h>
#include <time.h>

static double now(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t)) abort();
    return 1000. * t.tv_sec + t.tv_nsec / 1e6;
}

int main(int argc, char **argv) {
    if (argc != 4) return 2;
    double start = now();
    pid_t pid = fork();
    if (pid < 0) return 3;
    if (!pid) {
        if (!freopen("/dev/null", "w", stdout)) _exit(126);
        alarm(120);
        execv(argv[1], argv + 1);
        _exit(127);
    }
    int status;
    struct rusage ru;
    if (wait4(pid, &status, 0, &ru) != pid) return 4;
    double elapsed = now() - start;
    if (!WIFEXITED(status) || WEXITSTATUS(status)) {
        fprintf(stderr, "child status %d\n", status);
        return 5;
    }
    double cpu = (ru.ru_utime.tv_sec + ru.ru_stime.tv_sec) * 1000.
        + (ru.ru_utime.tv_usec + ru.ru_stime.tv_usec) / 1000.;
    printf("{\"ms\":%.3f,\"cpu_ms\":%.3f,\"rss_kib\":%ld}\n",
           elapsed, cpu, ru.ru_maxrss);
}
