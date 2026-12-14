package dev.nerdx.kapsula.data

import dev.nerdx.kapsula.data.repo.ShieldRepository
import org.junit.Assert.assertEquals
import org.junit.Test

class ShieldRepositoryTest {
    @Test fun siteKeyGroupsSubdomains() {
        assertEquals("example.com", ShieldRepository.siteKey("www.example.com"))
        assertEquals("example.com", ShieldRepository.siteKey("m.news.example.com"))
        assertEquals("example.co.uk", ShieldRepository.siteKey("shop.example.co.uk"))
        assertEquals("example.com", ShieldRepository.siteKey("EXAMPLE.com."))
    }
}
