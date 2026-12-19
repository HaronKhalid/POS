package com.digitaltakhleeq.pos.core

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** Security review SEC-13: release builds must never send the owner's password over plain HTTP. */
class ApiUrlPolicyTest {
    @Test
    fun releaseAcceptsHttpsOnly() {
        assertNull(ApiUrlPolicy.problem("https://pos.example.pk/api/v1/", allowCleartext = false))
        assertNotNull(ApiUrlPolicy.problem("http://pos.example.pk/api/v1/", allowCleartext = false))
        assertNotNull(ApiUrlPolicy.problem("HTTP://10.0.2.2:3000/api/v1/", allowCleartext = false))
        assertNotNull(ApiUrlPolicy.problem("ftp://pos.example.pk/", allowCleartext = false))
    }

    @Test
    fun debugMayUseALocalHttpServer() {
        assertNull(ApiUrlPolicy.problem("http://10.0.2.2:3000/api/v1/", allowCleartext = true))
        assertNull(ApiUrlPolicy.problem("https://pos.example.pk/api/v1/", allowCleartext = true))
    }

    @Test
    fun rejectsMalformedOrCredentialBearingAddresses() {
        assertNotNull(ApiUrlPolicy.problem("not a url", allowCleartext = true))
        assertNotNull(ApiUrlPolicy.problem("https://", allowCleartext = false))
        assertNotNull(ApiUrlPolicy.problem("https://user:pass@pos.example.pk/", allowCleartext = false))
    }
}
