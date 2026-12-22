// Aer.exe: what a person starts on Windows. It runs the package's own Node on
// the starter (runtime\boot.cjs) without a console window, and is gone.
#include <windows.h>
#include <wchar.h>

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR args, int show) {
  static wchar_t dir[4096], node[4200], command[32768];
  DWORD length = GetModuleFileNameW(NULL, dir, 4096);
  while (length > 0 && dir[length - 1] != L'\\') length--;
  dir[length] = 0;
  swprintf(node, 4200, L"%lsruntime\\node.exe", dir);
  swprintf(command, 32768, L"\"%ls\" \"%lsruntime\\boot.cjs\" %ls", node, dir, args ? args : L"");
  STARTUPINFOW start = { sizeof start };
  PROCESS_INFORMATION made;
  if (!CreateProcessW(node, command, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &start, &made)) {
    MessageBoxW(NULL, L"Aer could not start: its runtime folder is missing or damaged.", L"Aer", MB_ICONERROR);
    return 1;
  }
  CloseHandle(made.hThread);
  CloseHandle(made.hProcess);
  return 0;
}
