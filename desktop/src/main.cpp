// WIN68 HE desktop app: a native window hosting the configurator (webui) in WebView2.
//
// The page cannot use WebHID inside WebView2 (there is no device chooser there), so the keyboard is reached
// natively with SetupAPI and the HID API. The page talks to this process with postMessage:
//
//   page -> host   {"cmd":"devices"}
//                  {"cmd":"open","req":n,"path":p}     {"cmd":"close","path":p}
//                  {"cmd":"write","req":n,"path":p,"rid":r,"data":base64}
//   host -> page   {"event":"devices","devices":[{path,vendorId,productId,product,collections,opened}]}
//                  {"event":"input","path":p,"rid":r,"data":base64}
//                  {"req":n,"ok":bool,"error":text}
#include <windows.h>
#include <shlobj.h>
#include <dwmapi.h>

#include <atomic>
#include <cstring>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "WebView2.h"
#include "hid.h"
#include "json.h"

#define WM_APP_POST (WM_APP + 1)
#define TIMER_DEVICES 1
#define DEVICE_POLL_MS 1000

static const wchar_t *kClass = L"Win68HeWindow";
static const wchar_t *kTitle = L"WIN68 HE";
static const int kWidth = 1180, kHeight = 780;

// The two interfaces the app talks to: the open firmware, and the stock bootloader used for flashing.
struct Product { uint16_t vid, pid; };
static const Product kProducts[] = { { 0x1209, 0x0001 }, { 0x2E3C, 0x2F00 } };

static HWND g_hwnd;
static const int kResizeEdge = 6;
static const int kMinWidth = 720;
static const int kMinHeight = 480;   // px around the page where the window can be resized
static ICoreWebView2Controller *g_controller;
static ICoreWebView2 *g_webview;
static std::wstring g_exe_dir;
static std::map<std::string, std::unique_ptr<HidDevice>> g_open;     // key: utf-8 device path, UI thread only
static std::map<std::string, std::string> g_last_list;              // last device list sent, to send only changes

// ------------------------------------------------------------------ text helpers

static std::string to_utf8(const std::wstring &w)
{
    if (w.empty()) return {};
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr);
    std::string s(n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), s.data(), n, nullptr, nullptr);
    return s;
}

static std::wstring to_wide(const std::string &s)
{
    if (s.empty()) return {};
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), nullptr, 0);
    std::wstring w(n, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), (int)s.size(), w.data(), n);
    return w;
}

static const char kB64[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

static std::string base64_encode(const std::vector<uint8_t> &in)
{
    std::string out;
    out.reserve((in.size() + 2) / 3 * 4);
    for (size_t i = 0; i < in.size(); i += 3) {
        uint32_t v = in[i] << 16;
        if (i + 1 < in.size()) v |= in[i + 1] << 8;
        if (i + 2 < in.size()) v |= in[i + 2];
        out += kB64[(v >> 18) & 63];
        out += kB64[(v >> 12) & 63];
        out += i + 1 < in.size() ? kB64[(v >> 6) & 63] : '=';
        out += i + 2 < in.size() ? kB64[v & 63] : '=';
    }
    return out;
}

static std::vector<uint8_t> base64_decode(const std::string &in)
{
    std::vector<uint8_t> out;
    uint32_t acc = 0;
    int bits = 0;
    for (char c : in) {
        const char *p = c ? strchr(kB64, c) : nullptr;
        if (!p) continue;
        acc = (acc << 6) | (uint32_t)(p - kB64);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back((uint8_t)((acc >> bits) & 0xFF));
        }
    }
    return out;
}

// Diagnostics: %LOCALAPPDATA%\WIN68HE\host.log, one line per event. Kept small on purpose.
static void log_line(const char *what)
{
    static std::wstring path;
    if (path.empty()) {
        wchar_t appdata[MAX_PATH];
        SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, 0, appdata);
        CreateDirectoryW((std::wstring(appdata) + L"\\WIN68HE").c_str(), nullptr);
        path = std::wstring(appdata) + L"\\WIN68HE\\host.log";
    }
    if (FILE *f = _wfopen(path.c_str(), L"a")) {
        fprintf(f, "%s\n", what);
        fclose(f);
    }
}

// ------------------------------------------------------------------ COM glue

// Minimal stand-in for WRL's Callback<>: one class per WebView2 handler interface.
template <typename I, typename... Args>
class Handler final : public I {
public:
    using Fn = std::function<HRESULT(Args...)>;
    Handler(const IID &iid, Fn fn) : iid_(iid), fn_(std::move(fn)) {}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void **out) override
    {
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, iid_)) {
            *out = static_cast<I *>(this);
            AddRef();
            return S_OK;
        }
        *out = nullptr;
        return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return ++refs_; }
    ULONG STDMETHODCALLTYPE Release() override
    {
        ULONG r = --refs_;
        if (!r) delete this;
        return r;
    }
    HRESULT STDMETHODCALLTYPE Invoke(Args... a) override { return fn_(a...); }

private:
    IID iid_;
    Fn fn_;
    std::atomic<ULONG> refs_{ 1 };
};

// ------------------------------------------------------------------ messages to the page

// Any thread: queue a JSON message for the page. It is delivered on the UI thread.
static void post_to_page(const std::string &json)
{
    PostMessageW(g_hwnd, WM_APP_POST, 0, (LPARAM) new std::string(json));
}

static std::string device_json(const HidInfo &d, bool opened)
{
    std::string cols = "[";
    for (size_t i = 0; i < d.collections.size(); i++) {
        char b[64];
        snprintf(b, sizeof b, "%s[%u,%u]", i ? "," : "", d.collections[i].usagePage, d.collections[i].usage);
        cols += b;
    }
    cols += "]";
    char head[160];
    snprintf(head, sizeof head, "{\"vendorId\":%u,\"productId\":%u,", d.vendorId, d.productId);
    return std::string(head) + "\"path\":" + json_quote(to_utf8(d.path)) + ",\"product\":" + json_quote(to_utf8(d.product)) +
           ",\"collections\":" + cols + ",\"opened\":" + (opened ? "true" : "false") + "}";
}

// Send the device list when it changed (connect, disconnect, open or close).
static void send_devices(bool force)
{
    std::vector<HidInfo> found;
    log_line("enumerate");
    for (const auto &p : kProducts) {
        auto list = hid_enumerate(p.vid, p.pid);
        found.insert(found.end(), list.begin(), list.end());
    }
    log_line("enumerated");
    std::string json = "{\"event\":\"devices\",\"devices\":[";
    std::map<std::string, std::string> now;
    for (size_t i = 0; i < found.size(); i++) {
        std::string path = to_utf8(found[i].path);
        bool opened = g_open.count(path) && g_open[path]->isOpen();
        std::string item = device_json(found[i], opened);
        now[path] = item;
        json += (i ? "," : "") + item;
    }
    json += "]}";
    if (force || now != g_last_list) {
        g_last_list = now;
        post_to_page(json);
    }
}

// Runs on the HID reader thread: forward the report to the UI thread.
static void on_input(const std::wstring &path, uint8_t rid, const std::vector<uint8_t> &data, void *)
{
    std::string json = "{\"event\":\"input\",\"path\":" + json_quote(to_utf8(path)) +
                       ",\"rid\":" + std::to_string(rid) + ",\"data\":\"" + base64_encode(data) + "\"}";
    post_to_page(json);
}

static std::string result(double req, bool ok, const std::string &error = {})
{
    std::string r = "{\"req\":" + std::to_string((long long)req) + ",\"ok\":" + (ok ? "true" : "false");
    if (!error.empty()) r += ",\"error\":" + json_quote(error);
    return r + "}";
}

// ------------------------------------------------------------------ page commands (UI thread)

static void handle_message(const std::string &raw)
{
    JObject m;
    try { m = json_parse_flat(raw); }
    catch (...) { log_line("bad message"); return; }
    std::string cmd = js_str(m, "cmd");
    double req = js_num(m, "req", -1);
    std::string path = js_str(m, "path");

    if (cmd == "devices") {
        send_devices(true);
        return;
    }
    if (cmd == "win") {
        std::string act = js_str(m, "action");
        if (act == "min") ShowWindow(g_hwnd, SW_MINIMIZE);
        else if (act == "max") ShowWindow(g_hwnd, IsZoomed(g_hwnd) ? SW_RESTORE : SW_MAXIMIZE);
        else if (act == "close") PostMessageW(g_hwnd, WM_CLOSE, 0, 0);
        else if (act == "drag") { ReleaseCapture(); SendMessageW(g_hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0); }
        return;
    }
    if (cmd == "open") {
        std::string err;
        bool ok = false;
        for (const auto &p : kProducts) {
            for (auto &info : hid_enumerate(p.vid, p.pid)) {
                if (to_utf8(info.path) != path) continue;
                auto dev = std::make_unique<HidDevice>();
                ok = dev->open(info, on_input, nullptr, err);
                if (ok) g_open[path] = std::move(dev);
            }
        }
        if (!ok && err.empty()) err = "The keyboard is no longer connected.";
        post_to_page(result(req, ok, err));
        send_devices(true);
        return;
    }
    if (cmd == "close") {
        g_open.erase(path);
        send_devices(true);
        return;
    }
    if (cmd == "write") {
        std::string err;
        auto it = g_open.find(path);
        bool ok = it != g_open.end() &&
                  it->second->write((uint8_t)js_num(m, "rid", 0), base64_decode(js_str(m, "data")), err);
        if (it == g_open.end()) err = "The keyboard is not open.";
        post_to_page(result(req, ok, err));
        return;
    }
}

// ------------------------------------------------------------------ WebView2

typedef HRESULT(STDAPICALLTYPE *CreateEnvFn)(PCWSTR, PCWSTR, ICoreWebView2EnvironmentOptions *,
                                             ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *);

static void resize_webview()
{
    if (!g_controller) return;
    RECT r;
    GetClientRect(g_hwnd, &r);
    const int edge = IsZoomed(g_hwnd) ? 0 : kResizeEdge;
    r.left += edge; r.top += edge; r.right -= edge; r.bottom -= edge;
    g_controller->put_Bounds(r);
}

static void on_webview_ready()
{
    log_line("webview ready");
    ICoreWebView2Settings *s = nullptr;
    g_webview->get_Settings(&s);
    if (s) {
        // Right-click menus and DevTools stay off unless the environment variable is set.
        bool dev = GetEnvironmentVariableW(L"WIN68HE_DEVTOOLS", nullptr, 0) > 0;
        s->put_AreDevToolsEnabled(dev);
        s->put_AreDefaultContextMenusEnabled(dev);
        s->put_IsStatusBarEnabled(FALSE);
        s->put_IsZoomControlEnabled(FALSE);
        s->Release();
    }

    EventRegistrationToken tok;
    g_webview->add_WebMessageReceived(
        new Handler<ICoreWebView2WebMessageReceivedEventHandler, ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *>(
            IID_ICoreWebView2WebMessageReceivedEventHandler,
            [](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *args) -> HRESULT {
                LPWSTR json = nullptr;
                if (SUCCEEDED(args->get_WebMessageAsJson(&json)) && json) {
                    handle_message(to_utf8(json));
                    CoTaskMemFree(json);
                }
                return S_OK;
            }),
        &tok);

    // Serve the UI folder from a private https origin (modules and WebGL need a real origin).
    ICoreWebView2_3 *w3 = nullptr;
    if (SUCCEEDED(g_webview->QueryInterface(IID_ICoreWebView2_3, (void **)&w3)) && w3) {
        w3->SetVirtualHostNameToFolderMapping(L"app.local", (g_exe_dir + L"\\ui").c_str(),
                                              COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS);
        w3->Release();
    }
    log_line("navigate");
    g_webview->Navigate(L"https://app.local/index.html");
    log_line("timer");
    SetTimer(g_hwnd, TIMER_DEVICES, DEVICE_POLL_MS, nullptr);
    log_line("timer set");
}

static bool start_webview()
{
    HMODULE lib = LoadLibraryW((g_exe_dir + L"\\WebView2Loader.dll").c_str());
    if (!lib) return false;
    auto create = (CreateEnvFn)GetProcAddress(lib, "CreateCoreWebView2EnvironmentWithOptions");
    if (!create) return false;

    wchar_t appdata[MAX_PATH];
    SHGetFolderPathW(nullptr, CSIDL_LOCAL_APPDATA, nullptr, 0, appdata);
    std::wstring data_dir = std::wstring(appdata) + L"\\WIN68HE";

    HRESULT hr = create(
        nullptr, data_dir.c_str(), nullptr,
        new Handler<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, HRESULT, ICoreWebView2Environment *>(
            IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,
            [](HRESULT res, ICoreWebView2Environment *env) -> HRESULT {
                if (FAILED(res) || !env) return res;
                env->CreateCoreWebView2Controller(
                    g_hwnd,
                    new Handler<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, HRESULT, ICoreWebView2Controller *>(
                        IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
                        [](HRESULT res, ICoreWebView2Controller *ctl) -> HRESULT {
                            log_line("controller ready");
                            if (FAILED(res) || !ctl) return res;
                            g_controller = ctl;
                            g_controller->AddRef();
                            if (ICoreWebView2Controller2 *c2 = nullptr; SUCCEEDED(g_controller->QueryInterface(IID_ICoreWebView2Controller2, reinterpret_cast<void **>(&c2)))) {
                                COREWEBVIEW2_COLOR clear{ 0, 0, 0, 0 };
                                c2->put_DefaultBackgroundColor(clear);
                                c2->Release();
                            }
                            g_controller->get_CoreWebView2(&g_webview);
                            resize_webview();
                            on_webview_ready();
                            return S_OK;
                        }));
                return S_OK;
            }));
    // The loader stays loaded: its callbacks run after this function returns.
    return SUCCEEDED(hr);
}

// ------------------------------------------------------------------ window

// Acrylic backdrop (Windows 11), rounded corners, no coloured outline, dark mode.
static void apply_window_look(HWND h)
{
    MARGINS all{ -1, -1, -1, -1 };
    DwmExtendFrameIntoClientArea(h, &all);
    const DWORD dark = 1;
    DwmSetWindowAttribute(h, 20, &dark, sizeof dark);            // DWMWA_USE_IMMERSIVE_DARK_MODE
    const DWORD round = 2;
    DwmSetWindowAttribute(h, 33, &round, sizeof round);          // DWMWA_WINDOW_CORNER_PREFERENCE: round
    const COLORREF edge = RGB(12, 13, 17);   // border drawn in the page colour, so it disappears into the window
    DwmSetWindowAttribute(h, 34, &edge, sizeof edge);            // DWMWA_BORDER_COLOR: page colour
    const DWORD mica = 2;   // Mica: the Windows 11 app backdrop
    DwmSetWindowAttribute(h, 38, &mica, sizeof mica);           // DWMWA_SYSTEMBACKDROP_TYPE: main window (Mica)
}

// Edge resizing for the frameless window (no thick frame, so Windows does not resize it for us).
static int g_resize_hit = 0;
static POINT g_resize_from{};
static RECT g_resize_start{};

static LRESULT CALLBACK wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp)
{
    switch (msg) {
    case WM_SIZE:
        resize_webview();
        return 0;
    case WM_TIMER:
        if (wp == TIMER_DEVICES) send_devices(false);
        return 0;
    case WM_APP_POST: {
        std::unique_ptr<std::string> json(reinterpret_cast<std::string *>(lp));
        if (g_webview) {
            std::wstring w = to_wide(*json);
            g_webview->PostWebMessageAsJson(w.c_str());
        }
        return 0;
    }
    case WM_ERASEBKGND:
        return 1;
    case WM_NCCALCSIZE:
        if (wp) return 0;   // the whole window is client area: no Windows title bar or frame
        break;
    case WM_NCLBUTTONDOWN:
        switch (wp) {
        case HTLEFT: case HTRIGHT: case HTTOP: case HTBOTTOM:
        case HTTOPLEFT: case HTTOPRIGHT: case HTBOTTOMLEFT: case HTBOTTOMRIGHT:
            g_resize_hit = (int)wp;
            GetCursorPos(&g_resize_from);
            GetWindowRect(hwnd, &g_resize_start);
            SetCapture(hwnd);
            return 0;
        }
        break;
    case WM_MOUSEMOVE:
        if (g_resize_hit) {
            POINT p;
            GetCursorPos(&p);
            int dx = p.x - g_resize_from.x, dy = p.y - g_resize_from.y;
            RECT r = g_resize_start;
            if (g_resize_hit == HTLEFT || g_resize_hit == HTTOPLEFT || g_resize_hit == HTBOTTOMLEFT) r.left += dx;
            if (g_resize_hit == HTRIGHT || g_resize_hit == HTTOPRIGHT || g_resize_hit == HTBOTTOMRIGHT) r.right += dx;
            if (g_resize_hit == HTTOP || g_resize_hit == HTTOPLEFT || g_resize_hit == HTTOPRIGHT) r.top += dy;
            if (g_resize_hit == HTBOTTOM || g_resize_hit == HTBOTTOMLEFT || g_resize_hit == HTBOTTOMRIGHT) r.bottom += dy;
            if (r.right - r.left < kMinWidth) { if (g_resize_hit == HTLEFT || g_resize_hit == HTTOPLEFT || g_resize_hit == HTBOTTOMLEFT) r.left = r.right - kMinWidth; else r.right = r.left + kMinWidth; }
            if (r.bottom - r.top < kMinHeight) { if (g_resize_hit == HTTOP || g_resize_hit == HTTOPLEFT || g_resize_hit == HTTOPRIGHT) r.top = r.bottom - kMinHeight; else r.bottom = r.top + kMinHeight; }
            SetWindowPos(hwnd, nullptr, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
            return 0;
        }
        break;
    case WM_LBUTTONUP:
        if (g_resize_hit) { g_resize_hit = 0; ReleaseCapture(); return 0; }
        break;
    case WM_SETCURSOR:
        if (LOWORD(lp) == HTLEFT || LOWORD(lp) == HTRIGHT) { SetCursor(LoadCursorW(nullptr, IDC_SIZEWE)); return TRUE; }
        if (LOWORD(lp) == HTTOP || LOWORD(lp) == HTBOTTOM) { SetCursor(LoadCursorW(nullptr, IDC_SIZENS)); return TRUE; }
        if (LOWORD(lp) == HTTOPLEFT || LOWORD(lp) == HTBOTTOMRIGHT) { SetCursor(LoadCursorW(nullptr, IDC_SIZENWSE)); return TRUE; }
        if (LOWORD(lp) == HTTOPRIGHT || LOWORD(lp) == HTBOTTOMLEFT) { SetCursor(LoadCursorW(nullptr, IDC_SIZENESW)); return TRUE; }
        break;
    case WM_NCHITTEST: {
        RECT wr;
        GetWindowRect(hwnd, &wr);
        int x = (short)LOWORD(lp), y = (short)HIWORD(lp);
        if (IsZoomed(hwnd)) return HTCLIENT;
        bool left = x < wr.left + kResizeEdge, right = x >= wr.right - kResizeEdge;
        bool top = y < wr.top + kResizeEdge, bottom = y >= wr.bottom - kResizeEdge;
        if (top && left) return HTTOPLEFT;
        if (top && right) return HTTOPRIGHT;
        if (bottom && left) return HTBOTTOMLEFT;
        if (bottom && right) return HTBOTTOMRIGHT;
        if (left) return HTLEFT;
        if (right) return HTRIGHT;
        if (top) return HTTOP;
        if (bottom) return HTBOTTOM;
        return HTCLIENT;
    }
    case WM_CLOSE:
        KillTimer(hwnd, TIMER_DEVICES);
        g_open.clear();
        DestroyWindow(hwnd);
        return 0;
    case WM_DESTROY:
        if (g_controller) { g_controller->Close(); g_controller->Release(); g_controller = nullptr; }
        if (g_webview) { g_webview->Release(); g_webview = nullptr; }
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE, PWSTR, int show)
{
    log_line("start");
    wchar_t exe[MAX_PATH];
    GetModuleFileNameW(nullptr, exe, MAX_PATH);
    g_exe_dir = exe;
    g_exe_dir = g_exe_dir.substr(0, g_exe_dir.find_last_of(L'\\'));

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = wnd_proc;
    wc.hInstance = inst;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(246, 246, 248));
    wc.lpszClassName = kClass;
    RegisterClassExW(&wc);

    g_hwnd = CreateWindowExW(0, kClass, kTitle, WS_POPUP | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU,
                             CW_USEDEFAULT, CW_USEDEFAULT, kWidth, kHeight, nullptr, nullptr, inst, nullptr);
    if (!g_hwnd) return 1;
    apply_window_look(g_hwnd);
    ShowWindow(g_hwnd, show);

    log_line("window created");
    if (!start_webview()) {
        MessageBoxW(g_hwnd, L"WebView2 Runtime is missing or WebView2Loader.dll could not be loaded.", kTitle, MB_ICONERROR);
        return 1;
    }

    MSG msg;
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    return 0;
}
