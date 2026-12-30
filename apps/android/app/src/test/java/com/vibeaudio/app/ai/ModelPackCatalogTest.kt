package com.vibeaudio.app.ai

import org.junit.Assert.assertTrue
import org.junit.Test

class ModelPackCatalogTest {
    private val sha256Re = Regex("^[0-9a-f]{64}$")

    @Test
    fun allCatalogHashesAre64HexAndUrlsAreHttps() {
        assertTrue("Catalog must not be empty", ModelPackCatalog.ALL.isNotEmpty())
        for (pack in ModelPackCatalog.ALL) {
            assertTrue("Pack ${pack.id} must have files", pack.files.isNotEmpty())
            for (file in pack.files) {
                assertTrue(
                    "Invalid SHA-256 length/chars for ${pack.id}/${file.fileName}: ${file.sha256}",
                    sha256Re.matches(file.sha256.orEmpty().lowercase())
                )
                assertTrue(
                    "Non-HTTPS URL for ${pack.id}/${file.fileName}: ${file.url}",
                    file.url.startsWith("https://")
                )
            }
        }
    }
}
