package dev.nerdx.kapsula.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SpacesTest {
    @Test
    fun emptyOrBrokenGivesMainSpace() {
        assertEquals(listOf(Spaces.DEFAULT), Spaces.parse(""))
        assertEquals(listOf(Spaces.DEFAULT), Spaces.parse("{no es json"))
    }

    @Test
    fun roundTripKeepsMainFirstAndDropsDuplicates() {
        val list = listOf(Space("a1", "Trabajo", 0xFFFF9F00, "c1"), Spaces.DEFAULT, Space("a1", "Otro", 1))
        val parsed = Spaces.parse(Spaces.encode(list))
        assertEquals(listOf("principal", "a1"), parsed.map { it.id })
        assertEquals("c1", parsed[1].containerId)
        assertEquals("Trabajo", parsed[1].name)
        assertNull(parsed[0].containerId)
    }
}
