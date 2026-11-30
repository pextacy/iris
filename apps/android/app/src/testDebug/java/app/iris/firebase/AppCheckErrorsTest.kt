package app.iris.firebase

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppCheckErrorsTest {
    @Test
    fun recognisesAppCheckRejections() {
        assertTrue(AppCheckErrors.isRejectionText("Firebase App Check token is invalid."))
        assertTrue(AppCheckErrors.isRejectionText("PERMISSION_DENIED: missing app_check token"))
        assertTrue(AppCheckErrors.isRejectionText("AppCheck failed"))
        assertTrue(AppCheckErrors.isRejection(RuntimeException("wrapper", IllegalStateException("App-Check rejected"))))
    }

    @Test
    fun otherErrorsAreNotAppCheck() {
        assertFalse(AppCheckErrors.isRejectionText(null))
        assertFalse(AppCheckErrors.isRejectionText("Quota exceeded"))
        assertFalse(AppCheckErrors.isRejectionText("application checked out"))
        assertFalse(AppCheckErrors.isRejection(RuntimeException("timeout")))
        assertFalse(AppCheckErrors.isRejection(null))
    }
}
