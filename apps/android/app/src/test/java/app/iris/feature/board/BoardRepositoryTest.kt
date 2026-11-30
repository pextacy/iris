package app.iris.feature.board

import android.content.Context
import app.iris.AppContainer
import app.iris.core.board.Board
import app.iris.core.board.BoardCodeError
import app.iris.core.board.BoardOrigin
import app.iris.core.codec.withCrc
import app.iris.firebase.AuthRepo
import app.iris.firebase.FamilyStatus
import app.iris.firebase.FirestoreRepo
import app.iris.firebase.WriteResult
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class BoardRepositoryTest {

    @get:Rule
    val tmp = TemporaryFolder()

    private lateinit var filesDir: File
    private lateinit var scope: CoroutineScope
    private lateinit var firestore: FirestoreRepo
    private val pushed = mutableListOf<FamilyStatus>()

    private fun code(state: String, t: String, name: String? = null, extra: String = ""): String =
        withCrc("I1|$state$extra|T$t" + (name?.let { "|U$it" } ?: ""))

    /** Same code with its two CRC chars changed, so it decodes as BAD_CRC. */
    private fun badCrc(code: String): String {
        val crc = code.takeLast(2)
        val alt = if (crc == "AA") "BB" else "AA"
        return code.dropLast(2) + alt
    }

    @Before
    fun setUp() {
        resetSingleton()
        filesDir = tmp.newFolder("files")
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        pushed.clear()
        firestore = mockk()
        every { firestore.observeStatuses(any()) } returns emptyFlow()
        coEvery { firestore.putStatus(any(), any()) } answers {
            pushed += secondArg<FamilyStatus>()
            WriteResult.Unavailable
        }
    }

    @After
    fun tearDown() {
        scope.cancel()
        resetSingleton()
    }

    private fun resetSingleton() {
        val f = BoardRepository::class.java.getDeclaredField("instance")
        f.isAccessible = true
        f.set(null, null)
    }

    private fun repo(firebase: Boolean = false, uid: String? = null): BoardRepository {
        resetSingleton()
        val ctx = mockk<Context>()
        every { ctx.filesDir } returns filesDir
        val container = mockk<AppContainer>()
        every { container.appContext } returns ctx
        every { container.scope } returns scope
        every { container.firestore } returns firestore
        val auth = mockk<AuthRepo>()
        every { auth.uid } returns MutableStateFlow(uid)
        coEvery { auth.ensureSignedIn() } returns uid
        every { container.auth } returns auth
        every { container.firebaseAvailable } returns firebase
        return BoardRepository.get(container)
    }

    private val boardFile: File get() = File(filesDir, "board/board.json")

    // ---------------------------------------------------------------- pasted / forwarded SMS

    @Test
    fun forwardedSmsWithSeveralCodesMergesValidOnesAndListsInvalid() = runBlocking {
        val ayse = code("S", "2611181605", "Ayse")
        val mehmet = code("T", "2611181610", "Mehmet", extra = "|P2")
        val broken = badCrc(code("H", "2611181615", "Can"))
        val sms = """
            Fwd: Annemden: $ayse Iyiyim. - Ayse
            ---
            $mehmet Enkaz altindayim.
            Kuzen: $broken Yardima ihtiyacim var.
        """.trimIndent()

        val r = repo()
        val scan = r.pasteText(sms)

        assertEquals(2, scan.found.size)
        assertEquals(1, scan.invalid.size)
        assertEquals(BoardCodeError.BAD_CRC, scan.invalid.single().error)
        val keys = r.state.value.entries.map { it.personKey }.toSet()
        assertEquals(setOf("ayse", "mehmet"), keys)
        assertFalse(r.state.value.entries.any { it.name == "Can" })
        assertTrue(r.state.value.entries.all { it.origin == BoardOrigin.SMS })
        // Trapped sorts before safe.
        assertEquals("mehmet", r.state.value.entries.first().personKey)
        // Persisted to the temp-dir store.
        assertTrue(boardFile.isFile)
        assertTrue(boardFile.readText().contains(mehmet, ignoreCase = true))
        assertFalse(boardFile.readText().contains(broken, ignoreCase = true))
    }

    @Test
    fun onlyInvalidCodesLeaveTheBoardEmpty() = runBlocking {
        val r = repo()
        val scan = r.pasteText("garbled ${badCrc(code("S", "2611181605", "Ayse"))} and I1|S|T26111816")
        assertTrue(scan.found.isEmpty())
        assertTrue(scan.invalid.isNotEmpty())
        assertTrue(r.state.value.entries.isEmpty())
    }

    @Test
    fun latestTimeWinsAndHistoryCountsEachCodeOnce() = runBlocking {
        val r = repo()
        val early = code("H", "2611181605", "Ayse")
        val late = code("S", "2611181700", "Ayse")
        val older = code("T", "2611181500", "Ayse")

        r.pasteText(early)
        r.pasteText(late)
        assertEquals(late, r.state.value.entries.single().code)
        assertEquals(2, r.state.value.history.getValue("ayse").count)

        // An older status arriving later never overwrites the newer one, but is counted in history.
        r.pasteText(older)
        assertEquals(late, r.state.value.entries.single().code)
        assertEquals(3, r.state.value.history.getValue("ayse").count)

        // The same code pasted again (forwarded twice) does not inflate the history.
        r.pasteText("$late $late")
        assertEquals(3, r.state.value.history.getValue("ayse").count)
        assertEquals(listOf(early, late, older).map { it.uppercase() }, r.state.value.history.getValue("ayse").codes)

        // Same T as the current row: the existing row is kept.
        r.pasteText(code("H", "2611181700", "Ayse"))
        assertEquals(late, r.state.value.entries.single().code)
    }

    @Test
    fun boardSurvivesRestartFromTheFileStore() = runBlocking {
        val c = code("I", "2611181605", "Ayse", extra = "|J1")
        repo().pasteText(c)
        val again = repo()
        assertEquals(c, again.state.value.entries.single().code)
        assertEquals(1, again.state.value.history.getValue("ayse").count)
    }

    @Test
    fun corruptStoreFileStartsEmpty() {
        boardFile.parentFile!!.mkdirs()
        boardFile.writeText("{not json")
        assertTrue(repo().state.value.entries.isEmpty())
    }

    @Test
    fun removeAndClearOnlyTouchTheLocalBoard() = runBlocking {
        val r = repo()
        r.pasteText(code("S", "2611181605", "Ayse") + " " + code("H", "2611181605", "Mehmet"))
        r.removeEntry("ayse")
        assertEquals(listOf("mehmet"), r.state.value.entries.map { it.personKey })
        assertNull(r.state.value.history["ayse"])
        r.clearLocal()
        assertTrue(r.state.value.entries.isEmpty())
    }

    // ---------------------------------------------------------------- publishOwn without Firebase

    @Test
    fun publishOwnWithoutFamilyIsLocalOnly() = runBlocking {
        val r = repo()
        val mine = code("S", "2611181605", "Ben")
        assertEquals(PublishOutcome.LocalOnly, r.publishOwn(mine))
        assertEquals(mine, r.state.value.myCode)
        val e = r.state.value.entries.single()
        assertEquals(mine, e.code)
        assertEquals(BoardOrigin.MANUAL, e.origin)
        coVerify(exactly = 0) { firestore.putStatus(any(), any()) }
    }

    @Test
    fun publishOwnRejectsInvalidCode() = runBlocking {
        val r = repo()
        val out = r.publishOwn(badCrc(code("S", "2611181605", "Ben")))
        assertEquals(PublishOutcome.Invalid(BoardCodeError.BAD_CRC), out)
        assertTrue(r.state.value.entries.isEmpty())
        assertNull(r.state.value.myCode)
    }

    @Test
    fun publishOwnInFamilyWithoutFirebaseStaysLocal() = runBlocking {
        boardFile.parentFile!!.mkdirs()
        boardFile.writeText("""{"version":1,"familyId":"abcdefghijklmnopqrst"}""")
        val r = repo(firebase = false)
        val mine = code("H", "2611181605", "Ben")
        assertEquals(PublishOutcome.CloudUnavailable, r.publishOwn(mine))
        assertEquals(mine, r.state.value.entries.single().code)
        assertEquals(mine, r.state.value.myCode)
        coVerify(exactly = 0) { firestore.putStatus(any(), any()) }
    }

    @Test
    fun pastedWinnersAreSharedToFamilyButInvalidOnesAreNot() = runBlocking {
        boardFile.parentFile!!.mkdirs()
        boardFile.writeText("""{"version":1,"familyId":"abcdefghijklmnopqrst","shareReceived":true}""")
        val r = repo(firebase = true)
        val ok = code("T", "2611181605", "Ayse")
        val broken = badCrc(code("H", "2611181605", "Can"))
        r.pasteText("$ok\n$broken")
        assertEquals(listOf(ok), pushed.map { it.code })
        assertEquals("ayse", pushed.single().personKey)
    }

    @Test
    fun shareReceivedOffKeepsPastesLocal() = runBlocking {
        boardFile.parentFile!!.mkdirs()
        boardFile.writeText("""{"version":1,"familyId":"abcdefghijklmnopqrst","shareReceived":false}""")
        val r = repo(firebase = true)
        r.pasteText(code("T", "2611181605", "Ayse"))
        assertEquals(1, r.state.value.entries.size)
        assertTrue(pushed.isEmpty())
    }

    @Test
    fun familyCallsWithoutFirebaseDegrade() = runBlocking {
        val r = repo(firebase = false)
        assertEquals(FamilyOutcome.CloudUnavailable, r.createFamily("Aile"))
        assertEquals(FamilyOutcome.BadId, r.joinFamily("hi"))
        assertEquals(FamilyOutcome.CloudUnavailable, r.joinFamily("abcdefghijklmnopqrst"))
        assertNull(r.state.value.familyId)
        assertFalse(r.busy.value)
    }

    // ---------------------------------------------------------------- invite text

    @Test
    fun inviteTextRoundTrip() {
        val id = "Ab3dEf6hIj9kLm2nOp5q"
        for (intro in listOf("Join our Iris family board.", "Iris aile panomuza katıl: 1. adım, 2. adım")) {
            val text = BoardRepository.inviteText(id, intro)
            assertTrue(text.startsWith(intro))
            assertTrue(text.endsWith(BoardRepository.INVITE_PREFIX + id))
            assertEquals(id, BoardRepository.extractFamilyId(text))
            assertEquals(id, BoardRepository.inviteIdIn(text))
            // The tappable iris://family link opens Iris with the code prefilled.
            assertTrue(text.contains(BoardLinks.familyLink(id)))
            assertEquals(IrisLink.Family(id), BoardLinks.parse(BoardLinks.familyLink(id)))
            // Forwarded inside another message, with extra words around it.
            assertEquals(id, BoardRepository.extractFamilyId("Fwd: Annem yazdi -> $text <- tesekkurler aaaaaaaaaaaaaaaa"))
        }
    }

    @Test
    fun extractFamilyIdAcceptsBareIdAndRejectsAmbiguousText() {
        val id = "abcdefghijklmnopqrst"
        assertEquals(id, BoardRepository.extractFamilyId("  $id \n"))
        assertEquals(id, BoardRepository.extractFamilyId("iris-family: $id"))
        assertNull(BoardRepository.extractFamilyId("short"))
        assertNull(BoardRepository.extractFamilyId("$id ${id.reversed()}"))
        assertNull(BoardRepository.extractFamilyId(""))
        // Only a marked invite counts as an invite when text is shared into Iris.
        assertNull(BoardRepository.inviteIdIn(id))
        assertEquals(id, BoardRepository.inviteIdIn("iris-family: $id"))
    }

    @Test
    fun personKeyMatchesCore() = runBlocking {
        val r = repo()
        val anon = code("H", "2611181605")
        r.pasteText(anon)
        assertEquals(Board.personKeyFor(null, anon), r.state.value.entries.single().personKey)
    }

    // ---------------------------------------------------------------- unnamed own status (iOS parity)

    @Test
    fun unnamedOwnStatusIsPublishedUnderStableUidKey() = runBlocking {
        boardFile.parentFile!!.mkdirs()
        boardFile.writeText("""{"version":1,"familyId":"abcdefghijklmnopqrst"}""")
        val r = repo(firebase = true, uid = "uid123")
        r.publishOwn(code("S", "2611181605"))
        r.publishOwn(code("H", "2611181700"))
        assertEquals(listOf("u-uid123", "u-uid123"), pushed.map { it.personKey })
        // Named own statuses keep the name key, like every platform.
        r.publishOwn(code("S", "2611181800", "Ben"))
        assertEquals("ben", pushed.last().personKey)
    }

    @Test
    fun remoteUnnamedRowsKeepDocIdAndMyOwnRowIsSkipped() = runBlocking {
        val other = code("H", "2611181605")
        val mineRemote = code("S", "2611181606")
        fun row(key: String, c: String, state: String) =
            FamilyStatus(personKey = key, code = c, state = state, people = null, injured = null, building = null,
                needs = "", geohash = null, t = "2026-11-18T16:05:00Z", name = "")
        every { firestore.observeStatuses(any()) } returns
            flowOf(listOf(row("u-other", other, "H"), row("u-uid123", mineRemote, "S")))
        boardFile.parentFile!!.mkdirs()
        boardFile.writeText("""{"version":1,"familyId":"abcdefghijklmnopqrst"}""")
        val r = repo(firebase = true, uid = "uid123")
        assertEquals(listOf("u-other"), r.state.value.entries.map { it.personKey })
    }
}
