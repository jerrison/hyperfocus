package me.superfocus.clone;

final class OcrPayload {
    private OcrPayload() {}

    static String base64Payload(String dataUrl) {
        if (dataUrl == null) return null;
        String trimmed = dataUrl.trim();
        int comma = trimmed.indexOf(',');
        if (comma < 0) return null;
        String header = trimmed.substring(0, comma);
        if (!header.startsWith("data:image/") || !header.contains(";base64")) return null;
        String payload = trimmed.substring(comma + 1).trim();
        return payload.isEmpty() ? null : payload;
    }
}
