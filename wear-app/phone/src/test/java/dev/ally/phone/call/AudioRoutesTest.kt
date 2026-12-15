package dev.ally.phone.call

import org.junit.Assert.assertEquals
import org.junit.Test

class AudioRoutesTest {
    private val ear = AudioOutput("1:1", AudioOutput.Kind.Earpiece, "Earpiece")
    private val speaker = AudioOutput("2:2", AudioOutput.Kind.Speaker, "Speaker")
    private val buds = AudioOutput("7:9", AudioOutput.Kind.Bluetooth, "Pixel Buds Pro")
    private val budsLe = AudioOutput("26:10", AudioOutput.Kind.Bluetooth, "Pixel Buds Pro")

    @Test fun speakerIsTheDefaultWithoutHeadphones() = assertEquals(speaker, AudioRoutes.preferred(listOf(ear, speaker)))

    @Test fun headphonesWinWhenConnected() = assertEquals(buds, AudioRoutes.preferred(listOf(ear, speaker, buds)))

    @Test fun aHeadsetSeenTwiceIsListedOnce() =
        assertEquals(listOf(ear, speaker, buds), AudioRoutes.list(listOf(buds, budsLe, speaker, ear)))

    @Test fun theUsersPickStaysWhileItExists() = assertEquals(ear, AudioRoutes.next(listOf(ear, speaker), ear, emptyList()))

    @Test fun newHeadphonesTakeOver() = assertEquals(buds, AudioRoutes.next(listOf(ear, speaker, buds), ear, listOf(buds)))

    @Test fun removedHeadphonesFallBackToSpeaker() = assertEquals(speaker, AudioRoutes.next(listOf(ear, speaker), buds, emptyList()))
}
