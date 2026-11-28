// Native HID access for the desktop app: finds WIN68 HE interfaces, reads input reports, writes output reports.
#pragma once
#include <windows.h>
#include <cstdint>
#include <string>
#include <vector>

struct HidCollection { uint16_t usagePage; uint16_t usage; };

struct HidInfo {
    std::wstring path;                         // device interface path (stable while connected)
    uint16_t vendorId = 0, productId = 0;
    std::wstring product;
    std::vector<HidCollection> collections;    // top-level collections, as WebHID reports them
    uint16_t inputLen = 65, outputLen = 65;    // report lengths including the report-id byte
};

// Interfaces of every connected HID device that matches vid/pid (0 = any).
std::vector<HidInfo> hid_enumerate(uint16_t vid, uint16_t pid);

// An open handle with a background reader. Input reports arrive through the callback.
class HidDevice {
public:
    using InputFn = void (*)(const std::wstring &path, uint8_t reportId, const std::vector<uint8_t> &data, void *ctx);

    HidDevice() = default;
    ~HidDevice();
    HidDevice(const HidDevice &) = delete;
    HidDevice &operator=(const HidDevice &) = delete;

    bool open(const HidInfo &info, InputFn fn, void *ctx, std::string &err);
    void close();
    bool write(uint8_t reportId, const std::vector<uint8_t> &data, std::string &err);
    bool isOpen() const { return handle_ != INVALID_HANDLE_VALUE; }
    const HidInfo &info() const { return info_; }

private:
    void reader();
    HANDLE handle_ = INVALID_HANDLE_VALUE;
    HidInfo info_;
    InputFn fn_ = nullptr;
    void *ctx_ = nullptr;
    HANDLE thread_ = nullptr;
    volatile bool stop_ = false;
};
