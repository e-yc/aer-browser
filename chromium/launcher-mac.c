// Aer.app's own program, which a Mac starts. It becomes the browser.
//
// On Windows Aer's host starts the browser. On a Mac an app is the one process
// that was started: its place in the Dock, the links other programs send it and
// the camera it may use all go by that. So the host is started beside this
// process and says what the browser is to be started with; then this process goes
// on as Chromium, holding its end of the channel between the two.
#include <CoreFoundation/CoreFoundation.h>
#include <fcntl.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

// Two ends of a pipe, out of the way of the numbers they are to have.
static int joined(int ends[2]) {
  int made[2];
  if (pipe(made)) return 0;
  for (int i = 0; i < 2; i++) {
    ends[i] = fcntl(made[i], F_DUPFD_CLOEXEC, 20);
    close(made[i]);
  }
  return ends[0] > 0 && ends[1] > 0;
}

static int failed(void) {
  CFOptionFlags pressed;
  CFUserNotificationDisplayAlert(0, kCFUserNotificationStopAlertLevel, NULL, NULL, NULL, CFSTR("Aer could not start"), CFSTR("A part of it is missing or damaged."), NULL, NULL, NULL, &pressed);
  return 1;
}

int main(int count, char** given) {
  char start[PATH_MAX], here[PATH_MAX], node[PATH_MAX], boot[PATH_MAX], browser[PATH_MAX];
  uint32_t room = sizeof start;
  if (_NSGetExecutablePath(start, &room) || !realpath(start, here)) return failed();
  *strrchr(here, '/') = 0;
  snprintf(node, sizeof node, "%s/../Resources/aer/runtime/node", here);
  snprintf(boot, sizeof boot, "%s/../Resources/aer/runtime/boot.cjs", here);
  snprintf(browser, sizeof browser, "%s/Chromium", here);

  int to[2], from[2], words[2];
  if (!joined(to) || !joined(from) || !joined(words)) return failed();
  const pid_t host = fork();
  if (host == 0) {
    // See the start of src/host/host.ts.
    dup2(from[0], 3);
    dup2(to[1], 4);
    dup2(words[1], 5);
    setenv("AER_BESIDE_BROWSER", "1", 1);
    char** args = calloc(count + 2, sizeof *args);
    args[0] = node;
    args[1] = boot;
    for (int i = 1; i < count; i++) args[i + 1] = given[i];
    execv(node, args);
    _exit(127);
  }
  close(from[0]);
  close(to[1]);
  close(words[1]);

  // What the browser is to be started with, each word with a zero after it.
  size_t length = 0, size = 1 << 16;
  char* said = malloc(size);
  for (ssize_t got; (got = read(words[0], said + length, size - length)) > 0;)
    if ((length += got) == size) said = realloc(said, size *= 2);
  if (host < 0 || length == 0 || said[length - 1] != 0) {
    waitpid(host, NULL, 0);
    return failed();
  }
  size_t many = 0;
  for (size_t i = 0; i < length; i++) many += said[i] == 0;
  char** args = calloc(many + 2, sizeof *args);
  args[0] = browser;
  char* word = said;
  for (size_t i = 1; i <= many; i++, word += strlen(word) + 1) args[i] = word;

  dup2(to[0], 3);
  dup2(from[1], 4);
  execv(browser, args);
  return failed();
}
