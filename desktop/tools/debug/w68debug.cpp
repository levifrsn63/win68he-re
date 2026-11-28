// w68debug: console debug tool for the WIN68 HE open firmware.
// Talks to the vendor configuration interface (usage page 0xFF00) with the same commands the web app uses.
//
//   w68debug info                       firmware version, protocol, counts
//   w68debug live [seconds]             which keys the keyboard reports as pressed, updated every 50 ms
//   w68debug keymap <layer> <first> <n> keymap entries (codes in hex)
//   w68debug setkey <layer> <key> <hex> set one keymap entry
//   w68debug socd                       the SOCD (snap tap) pairs
//   w68debug upload <file.bin>          upload a compiled script blob, then read it back and compare
//   w68debug readscripts <out.bin>      save the stored script blob
//   w68debug stop                       stop every running script
//   w68debug defaults                   reset settings to factory defaults and save
//   w68debug raw <cmd hex> [arg hex...] send any command and print the reply
//
// Close the browser's configurator first if it refuses to open the device.
#include <windows.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "../../src/hid.h"
#include "keylabels.h"

namespace {

struct Reply { uint8_t cmd; std::vector<uint8_t> data; };

std::mutex g_mu;
std::condition_variable g_cv;
std::deque<Reply> g_replies;
HidDevice g_dev;

void on_input(const std::wstring &, uint8_t, const std::vector<uint8_t> &data, void *) {
    if (data.empty()) return;
    std::lock_guard<std::mutex> lock(g_mu);
    g_replies.push_back({ data[0], data });
    g_cv.notify_all();
}

bool open_config(void) {
    for (auto &info : hid_enumerate(0x1209, 0x0001)) {
        for (auto &c : info.collections) {
            if (c.usagePage != 0xFF00) continue;
            std::string err;
            if (g_dev.open(info, on_input, nullptr, err)) return true;
            fprintf(stderr, "open failed: %s\n", err.c_str());
        }
    }
    fprintf(stderr, "No WIN68 HE configuration interface found. Is the keyboard plugged in with the open firmware?\n");
    return false;
}

// One request, one reply with the same command byte. Times out after one second.
bool request(uint8_t cmd, const std::vector<uint8_t> &args, std::vector<uint8_t> &reply) {
    std::vector<uint8_t> payload(64, 0);
    payload[0] = cmd;
    for (size_t i = 0; i < args.size() && i + 1 < 64; i++) payload[i + 1] = args[i];
    {
        std::lock_guard<std::mutex> lock(g_mu);
        g_replies.clear();
    }
    std::string err;
    if (!g_dev.write(0, payload, err)) { fprintf(stderr, "write failed: %s\n", err.c_str()); return false; }
    std::unique_lock<std::mutex> lock(g_mu);
    auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(1);
    while (true) {
        for (auto it = g_replies.begin(); it != g_replies.end(); ++it) {
            if (it->cmd == cmd) { reply = it->data; g_replies.erase(it); return true; }
        }
        if (g_cv.wait_until(lock, deadline) == std::cv_status::timeout) break;
    }
    fprintf(stderr, "no reply to command %02x\n", cmd);
    return false;
}

uint16_t u16(const std::vector<uint8_t> &b, size_t o) { return (uint16_t)(b[o] | (b[o + 1] << 8)); }

void cmd_info() {
    std::vector<uint8_t> r;
    if (!request(0x01, {}, r)) return;
    printf("protocol %u, frames %u, calibrated %s, keys %u, layers %u, socd pairs %u, light modes %u, firmware %u.%u.%u\n",
           u16(r, 2), (unsigned)(r[4] | (r[5] << 8) | (r[6] << 16) | (r[7] << 24)), r[8] ? "yes" : "no",
           r[9], r[10], r[11], r[12], r[13], r[14], r[15]);
}

void cmd_live(int seconds) {
    auto end = std::chrono::steady_clock::now() + std::chrono::seconds(seconds);
    std::string last;
    while (std::chrono::steady_clock::now() < end) {
        std::vector<uint8_t> r;
        if (request(0x04, { 0, 51 }, r)) {
            std::string now;
            for (int k = 0; k < 68; k++) {
                if (r[4 + k / 8] & (1 << (k % 8))) {
                    if (!now.empty()) now += " + ";
                    now += kKeyLabels[k];
                }
            }
            if (now != last) {
                printf("%s\n", now.empty() ? "(none)" : now.c_str());
                fflush(stdout);
                last = now;
            }
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
}

void cmd_keymap(int layer, int first, int n) {
    std::vector<uint8_t> r;
    if (!request(0x12, { (uint8_t)layer, (uint8_t)first, (uint8_t)n }, r)) return;
    for (int k = 0; k < r[4]; k++)
        printf("layer %d key %2d (%s) = %04x\n", layer, first + k, kKeyLabels[first + k], u16(r, 5 + 2 * k));
}

void cmd_setkey(int layer, int key, unsigned code) {
    std::vector<uint8_t> r;
    request(0x13, { (uint8_t)layer, (uint8_t)key, 1, (uint8_t)(code & 255), (uint8_t)(code >> 8) }, r);
    printf("layer %d key %d (%s) set to %04x\n", layer, key, kKeyLabels[key], code);
}

void cmd_socd() {
    std::vector<uint8_t> r;
    if (!request(0x14, {}, r)) return;
    for (int p = 0; p < 8; p++) {
        int a = r[2 + 4 * p], b = r[3 + 4 * p], mode = r[4 + 4 * p];
        printf("pair %d: %s + %s mode %d\n", p, a < 68 ? kKeyLabels[a] : "-", b < 68 ? kKeyLabels[b] : "-", mode);
    }
}

bool upload(const std::vector<uint8_t> &blob) {
    std::vector<uint8_t> r;
    if (!request(0x40, { (uint8_t)(blob.size() & 255), (uint8_t)(blob.size() >> 8) }, r) || r[1]) { printf("begin refused\n"); return false; }
    for (size_t off = 0; off < blob.size(); off += 56) {
        std::vector<uint8_t> args{ (uint8_t)(off & 255), (uint8_t)(off >> 8), 0 };
        size_t n = std::min<size_t>(56, blob.size() - off);
        args[2] = (uint8_t)n;
        args.insert(args.end(), blob.begin() + off, blob.begin() + off + n);
        if (!request(0x41, args, r) || r[1]) { printf("data at %zu refused\n", off); return false; }
    }
    if (!request(0x42, {}, r) || r[2]) { printf("commit refused, code %d\n", r.size() > 2 ? r[2] : -1); return false; }
    printf("uploaded and committed %zu bytes\n", blob.size());
    return true;
}

std::vector<uint8_t> read_scripts() {
    std::vector<uint8_t> first, blob;
    if (!request(0x43, { 0, 0 }, first)) return {};
    size_t total = u16(first, 2);
    blob.resize(total);
    size_t off = 0;
    while (off < total) {
        std::vector<uint8_t> r;
        if (off && !request(0x43, { (uint8_t)(off & 255), (uint8_t)(off >> 8) }, r)) break;
        const std::vector<uint8_t> &src = off ? r : first;
        size_t n = src[4];
        if (!n) break;
        memcpy(blob.data() + off, src.data() + 5, n);
        off += n;
    }
    return blob;
}

bool read_file(const char *path, std::vector<uint8_t> &out) {
    FILE *f = fopen(path, "rb");
    if (!f) return false;
    uint8_t buf[4096];
    size_t n;
    while ((n = fread(buf, 1, sizeof buf, f)) > 0) out.insert(out.end(), buf, buf + n);
    fclose(f);
    return true;
}

}  // namespace

int main(int argc, char **argv) {
    if (argc < 2) { fprintf(stderr, "usage: w68debug <command> [args]  (see the top of w68debug.cpp)\n"); return 1; }
    if (!open_config()) return 2;
    std::string cmd = argv[1];

    if (cmd == "info") cmd_info();
    else if (cmd == "live") cmd_live(argc > 2 ? atoi(argv[2]) : 30);
    else if (cmd == "keymap" && argc >= 5) cmd_keymap(atoi(argv[2]), atoi(argv[3]), atoi(argv[4]));
    else if (cmd == "setkey" && argc >= 5) cmd_setkey(atoi(argv[2]), atoi(argv[3]), (unsigned)strtoul(argv[4], nullptr, 16));
    else if (cmd == "socd") cmd_socd();
    else if (cmd == "upload" && argc >= 3) {
        std::vector<uint8_t> blob;
        if (!read_file(argv[2], blob)) { printf("cannot read %s\n", argv[2]); return 3; }
        std::vector<uint8_t> back;
        if (!upload(blob)) return 4;
        back = read_scripts();
        printf("readback %s (%zu bytes)\n", back == blob ? "identical" : "DIFFERENT", back.size());
    }
    else if (cmd == "readscripts" && argc >= 3) {
        auto blob = read_scripts();
        FILE *f = fopen(argv[2], "wb");
        if (!f) return 3;
        fwrite(blob.data(), 1, blob.size(), f);
        fclose(f);
        printf("saved %zu bytes\n", blob.size());
    }
    else if (cmd == "stop") {
        std::vector<uint8_t> r;
        request(0x45, {}, r);
        printf("all scripts stopped\n");
    }
    else if (cmd == "defaults") {
        std::vector<uint8_t> r;
        request(0x31, {}, r);
        request(0x30, {}, r);
        printf("settings reset to defaults and saved\n");
    }
    else if (cmd == "raw" && argc >= 3) {
        std::vector<uint8_t> args;
        for (int i = 3; i < argc; i++) args.push_back((uint8_t)strtoul(argv[i], nullptr, 16));
        std::vector<uint8_t> r;
        if (request((uint8_t)strtoul(argv[2], nullptr, 16), args, r)) {
            for (size_t i = 0; i < r.size() && i < 16; i++) printf("%02x ", r[i]);
            printf("\n");
        }
    }
    else { fprintf(stderr, "unknown command: %s\n", cmd.c_str()); return 1; }

    g_dev.close();
    return 0;
}
