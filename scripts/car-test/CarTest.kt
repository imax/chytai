package com.maxua.chytai

import android.content.ComponentName
import android.util.Log
import androidx.media3.common.Player
import androidx.media3.session.MediaBrowser
import androidx.media3.session.SessionToken
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.common.util.concurrent.ListenableFuture
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

// What Android Auto does, with no screen of the app opened: connects to the app's service, reads the list, taps a book.
@RunWith(AndroidJUnit4::class)
class CarTest {
  private val inst = InstrumentationRegistry.getInstrumentation()

  private fun <T> main(f: () -> T): T {
    var out: Result<T>? = null
    inst.runOnMainSync { out = runCatching(f) }
    return out!!.getOrThrow()
  }

  private fun <T> wait(f: () -> ListenableFuture<T>): T = main(f).get(40, TimeUnit.SECONDS)

  private fun say(s: String) { Log.i("CARTEST", s) }

  private fun state(b: MediaBrowser) = main {
    "${b.currentMediaItem?.mediaId} | ${b.mediaMetadata.title} | ${b.mediaMetadata.artist} | playing=${b.isPlaying} state=${b.playbackState} ${b.currentPosition}/${b.duration} items=${b.mediaItemCount} err=${b.playerError?.errorCodeName}"
  }

  private fun until(b: MediaBrowser, what: String, sec: Int, f: () -> Boolean) {
    repeat(sec * 2) {
      if (main(f)) return say("ok $what: ${state(b)}")
      Thread.sleep(500)
    }
    say("FAIL $what: ${state(b)}")
    throw AssertionError("$what: ${state(b)}")
  }

  @Test
  fun listens() {
    val ctx = inst.targetContext
    val token = SessionToken(ctx, ComponentName(ctx, "com.audiobrowser.Service"))
    val t = System.currentTimeMillis()
    val b = wait { MediaBrowser.Builder(ctx, token).buildAsync() }
    val root = wait { b.getLibraryRoot(null) }.value!!
    val tabs = wait { b.getChildren(root.mediaId, 0, 50, null) }.value!!
    say("tabs: ${tabs.map { "${it.mediaId} ${it.mediaMetadata.title}" }}")
    val books = wait { b.getChildren(tabs[0].mediaId, 0, 50, null) }.value!!
    say("books after ${System.currentTimeMillis() - t} ms: ${books.map { "${it.mediaId} | ${it.mediaMetadata.title} | ${it.mediaMetadata.subtitle} | ${it.mediaMetadata.artworkUri}" }}")
    assertEquals("Мисливські усмішки", books[0].mediaMetadata.title.toString())
    val art = ctx.contentResolver.openInputStream(books[0].mediaMetadata.artworkUri!!)!!.use { it.readBytes().size }
    say("cover bytes $art")
    assertTrue(art > 1000)

    main { b.setMediaItem(books[0]); b.prepare(); b.play() }
    until(b, "silence while the voice is made", 8) { b.mediaMetadata.artist?.toString() == "Готую голос…" }
    until(b, "plays", 25) { b.isPlaying && b.currentPosition > 500 && b.duration in 1..20000 }
    val first = main { b.currentMediaItem!!.mediaId }
    until(b, "the next piece waits in the queue", 15) { b.mediaItemCount == 2 }
    until(b, "goes on by itself", 20) { b.currentMediaItem!!.mediaId != first && b.isPlaying }
    Thread.sleep(3000)
    val at = main { b.currentPosition }
    main { b.seekBack() }
    Thread.sleep(1500)
    say("after -15 from $at: ${state(b)}")
    main { b.pause() }
    until(b, "pause", 5) { !b.isPlaying }
    main { b.play() }
    until(b, "goes on after the pause", 10) { b.isPlaying }
    val found = wait { b.search("мисливських усмішок", null) }
    say("search: ${found.resultCode}")
    main { b.stop(); b.release() }
  }
}
