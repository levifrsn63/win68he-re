#include "hid.h"

#include <winternl.h>
#include <ntstatus.h>
#include <hidusage.h>
#include <hidpi.h>
#include <hidsdi.h>
#include <setupapi.h>

#include <algorithm>

#pragma comment(lib, "setupapi.lib")
#pragma comment(lib, "hid.lib")

namespace {

std::wstring system_error_text(DWORD code)
{
    wchar_t buf[256] = L"";
    FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, nullptr, code, 0, buf, 256, nullptr);
    return buf;
}

std::string to_utf8(const std::wstring &w)
{
    if (w.empty()) return {};
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), nullptr, 0, nullptr, nullptr);
    std::string s(n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), (int)w.size(), s.data(), n, nullptr, nullptr);
    return s;
}

// Top-level collections of the device's HID descriptor (what WebHID exposes as `collections`).
std::vector<HidCollection> top_collections(PHIDP_PREPARSED_DATA pp)
{
    std::vector<HidCollection> out;
    ULONG count = 0;
    HidP_GetLinkCollectionNodes(nullptr, &count, pp);
    std::vector<HIDP_LINK_COLLECTION_NODE> nodes(count);
    if (count && HidP_GetLinkCollectionNodes(nodes.data(), &count, pp) == HIDP_STATUS_SUCCESS) {
        for (const auto &node : nodes)
            if (node.Parent == 0 && node.LinkUsagePage)
                out.push_back({ node.LinkUsagePage, node.LinkUsage });
    }
    return out;
}

}  // namespace

std::vector<HidInfo> hid_enumerate(uint16_t vid, uint16_t pid)
{
    std::vector<HidInfo> out;
    GUID hidGuid;
    HidD_GetHidGuid(&hidGuid);
    HDEVINFO set = SetupDiGetClassDevsW(&hidGuid, nullptr, nullptr, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
    if (set == INVALID_HANDLE_VALUE) return out;

    for (DWORD i = 0;; i++) {
        SP_DEVICE_INTERFACE_DATA iface{};
        iface.cbSize = sizeof(iface);
        if (!SetupDiEnumDeviceInterfaces(set, nullptr, &hidGuid, i, &iface)) break;

        DWORD need = 0;
        SetupDiGetDeviceInterfaceDetailW(set, &iface, nullptr, 0, &need, nullptr);
        std::vector<BYTE> buf(need);
        auto *detail = reinterpret_cast<SP_DEVICE_INTERFACE_DETAIL_DATA_W *>(buf.data());
        detail->cbSize = sizeof(SP_DEVICE_INTERFACE_DETAIL_DATA_W);
        if (!SetupDiGetDeviceInterfaceDetailW(set, &iface, detail, need, nullptr, nullptr)) continue;

        // No access rights: only needed to read identity and capabilities.
        HANDLE h = CreateFileW(detail->DevicePath, 0, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, 0, nullptr);
        if (h == INVALID_HANDLE_VALUE) continue;

        HIDD_ATTRIBUTES attr{};
        attr.Size = sizeof(attr);
        if (HidD_GetAttributes(h, &attr) && (!vid || attr.VendorID == vid) && (!pid || attr.ProductID == pid)) {
            HidInfo info;
            info.path = detail->DevicePath;
            info.vendorId = attr.VendorID;
            info.productId = attr.ProductID;
            wchar_t name[256] = L"";
            if (HidD_GetProductString(h, name, sizeof(name))) info.product = name;
            PHIDP_PREPARSED_DATA pp = nullptr;
            if (HidD_GetPreparsedData(h, &pp)) {
                HIDP_CAPS caps{};
                if (HidP_GetCaps(pp, &caps) == HIDP_STATUS_SUCCESS) {
                    info.inputLen = caps.InputReportByteLength;
                    info.outputLen = caps.OutputReportByteLength;
                }
                info.collections = top_collections(pp);
                HidD_FreePreparsedData(pp);
            }
            out.push_back(info);
        }
        CloseHandle(h);
    }
    SetupDiDestroyDeviceInfoList(set);
    return out;
}

HidDevice::~HidDevice() { close(); }

bool HidDevice::open(const HidInfo &info, InputFn fn, void *ctx, std::string &err)
{
    close();
    handle_ = CreateFileW(info.path.c_str(), GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE,
                          nullptr, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, nullptr);
    if (handle_ == INVALID_HANDLE_VALUE) {
        err = to_utf8(system_error_text(GetLastError()));
        return false;
    }
    info_ = info;
    fn_ = fn;
    ctx_ = ctx;
    stop_ = false;
    thread_ = CreateThread(
        nullptr, 0,
        [](LPVOID p) -> DWORD { static_cast<HidDevice *>(p)->reader(); return 0; },
        this, 0, nullptr);
    return true;
}

void HidDevice::close()
{
    if (!isOpen()) return;
    stop_ = true;
    if (thread_) {
        WaitForSingleObject(thread_, 2000);
        CloseHandle(thread_);
        thread_ = nullptr;
    }
    CloseHandle(handle_);
    handle_ = INVALID_HANDLE_VALUE;
}

void HidDevice::reader()
{
    HANDLE ev = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    std::vector<uint8_t> buf(info_.inputLen);
    while (!stop_) {
        OVERLAPPED ov{};
        ov.hEvent = ev;
        std::fill(buf.begin(), buf.end(), 0);
        DWORD got = 0;
        if (!ReadFile(handle_, buf.data(), (DWORD)buf.size(), &got, &ov)) {
            if (GetLastError() != ERROR_IO_PENDING) break;         // device was unplugged
            // Wait in short slices so close() never blocks on a read.
            while (!stop_ && WaitForSingleObject(ev, 100) == WAIT_TIMEOUT) {}
            if (stop_) { CancelIo(handle_); break; }
            if (!GetOverlappedResult(handle_, &ov, &got, FALSE)) break;
        }
        if (got > 0 && fn_) {
            // Windows prefixes every report with its id (0 when the device uses none).
            std::vector<uint8_t> data(buf.begin() + 1, buf.begin() + got);
            fn_(info_.path, buf[0], data, ctx_);
        }
    }
    CloseHandle(ev);
}

bool HidDevice::write(uint8_t reportId, const std::vector<uint8_t> &data, std::string &err)
{
    if (!isOpen()) { err = "device is not open"; return false; }
    std::vector<uint8_t> out(info_.outputLen, 0);
    out[0] = reportId;
    for (size_t i = 0; i < data.size() && i + 1 < out.size(); i++) out[i + 1] = data[i];

    OVERLAPPED ov{};
    ov.hEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    DWORD wrote = 0;
    bool ok = WriteFile(handle_, out.data(), (DWORD)out.size(), &wrote, &ov);
    if (!ok && GetLastError() == ERROR_IO_PENDING)
        ok = WaitForSingleObject(ov.hEvent, 1000) == WAIT_OBJECT_0 && GetOverlappedResult(handle_, &ov, &wrote, FALSE);
    if (!ok) err = to_utf8(system_error_text(GetLastError()));
    CloseHandle(ov.hEvent);
    return ok;
}
