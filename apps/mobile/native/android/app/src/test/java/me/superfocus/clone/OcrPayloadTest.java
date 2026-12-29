package me.superfocus.clone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class OcrPayloadTest {

    @Test
    public void extractsBase64PayloadFromImageDataUrls() {
        assertEquals("iVBORw0KGgo=", OcrPayload.base64Payload("data:image/png;base64,iVBORw0KGgo="));
        assertEquals("AAAA", OcrPayload.base64Payload("  data:image/jpeg;charset=utf-8;base64,AAAA  "));
    }

    @Test
    public void rejectsMissingOrNonImageDataUrls() {
        assertNull(OcrPayload.base64Payload(null));
        assertNull(OcrPayload.base64Payload(""));
        assertNull(OcrPayload.base64Payload("not-a-data-url"));
        assertNull(OcrPayload.base64Payload("data:text/plain;base64,AAAA"));
        assertNull(OcrPayload.base64Payload("data:image/png,raw"));
        assertNull(OcrPayload.base64Payload("data:image/png;base64,   "));
    }
}
