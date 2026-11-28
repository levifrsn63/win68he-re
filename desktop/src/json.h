// Tiny JSON helpers for the page <-> host messages. Messages are flat objects; values are strings,
// numbers or booleans. Anything fancier is not needed and is not supported.
#pragma once
#include <cstdint>
#include <cstdio>
#include <map>
#include <string>

struct JValue {
    enum Kind { None, String, Number, Bool } kind = None;
    std::string s;
    double n = 0;
    bool b = false;
};

using JObject = std::map<std::string, JValue>;

// Parse one flat JSON object. Unknown syntax yields whatever was read before it.
// A web message can arrive as a JSON string holding the JSON object; unwrap that first.
inline std::string json_unwrap(const std::string &raw)
{
    if (raw.empty() || raw[0] != '"') return raw;
    std::string out;
    for (size_t i = 1; i < raw.size() && raw[i] != '"'; i++) {
        if (raw[i] == '\\' && i + 1 < raw.size()) {
            char e = raw[++i];
            out += e == 'n' ? '\n' : e == 't' ? '\t' : e == 'r' ? '\r' : e;
        } else out += raw[i];
    }
    return out;
}

inline JObject json_parse_flat(const std::string &src0)
{
    const std::string src = json_unwrap(src0);
    JObject out;
    size_t i = 0, n = src.size();
    auto skip = [&] { while (i < n && (src[i] == ' ' || src[i] == '\t' || src[i] == '\r' || src[i] == '\n' || src[i] == ',' || src[i] == '{' || src[i] == '}')) i++; };
    auto read_string = [&]() -> std::string {
        std::string r;
        if (i >= n || src[i] != '"') return r;
        i++;
        while (i < n && src[i] != '"') {
            char c = src[i++];
            if (c != '\\' || i >= n) { r += c; continue; }
            char e = src[i++];
            switch (e) {
            case 'n': r += '\n'; break;
            case 't': r += '\t'; break;
            case 'r': r += '\r'; break;
            case 'b': r += '\b'; break;
            case 'f': r += '\f'; break;
            case 'u': {
                if (i + 4 > n) return r;
                unsigned cp = (unsigned)std::stoul(src.substr(i, 4), nullptr, 16);
                i += 4;
                if (cp < 0x80) r += (char)cp;
                else if (cp < 0x800) { r += (char)(0xC0 | (cp >> 6)); r += (char)(0x80 | (cp & 0x3F)); }
                else { r += (char)(0xE0 | (cp >> 12)); r += (char)(0x80 | ((cp >> 6) & 0x3F)); r += (char)(0x80 | (cp & 0x3F)); }
                break;
            }
            default: r += e;   // \" \\ \/
            }
        }
        i++;   // closing quote
        return r;
    };
    while (i < n) {
        skip();
        if (i >= n || src[i] != '"') break;
        std::string key = read_string();
        while (i < n && src[i] != ':') i++;
        if (i >= n) break;
        i++;
        while (i < n && src[i] == ' ') i++;
        if (i >= n) break;
        JValue v;
        if (i < n && src[i] == '"') { v.kind = JValue::String; v.s = read_string(); }
        else if (src.compare(i, 4, "true") == 0) { v.kind = JValue::Bool; v.b = true; i += 4; }
        else if (src.compare(i, 5, "false") == 0) { v.kind = JValue::Bool; v.b = false; i += 5; }
        else if (i < n && (src[i] == '-' || (src[i] >= '0' && src[i] <= '9'))) {
            size_t used = 0;
            v.kind = JValue::Number;
            v.n = std::stod(src.substr(i), &used);
            i += used;
        }
        out[key] = v;
    }
    return out;
}

inline std::string js_str(const JObject &o, const char *key)
{
    auto it = o.find(key);
    return it != o.end() && it->second.kind == JValue::String ? it->second.s : std::string();
}

inline double js_num(const JObject &o, const char *key, double fallback = 0)
{
    auto it = o.find(key);
    return it != o.end() && it->second.kind == JValue::Number ? it->second.n : fallback;
}

// JSON string literal, with the escapes JSON requires.
inline std::string json_quote(const std::string &s)
{
    std::string out = "\"";
    for (unsigned char c : s) {
        switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
            if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); out += b; }
            else out += (char)c;
        }
    }
    return out + "\"";
}
