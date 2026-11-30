package app.iris

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.runtime.CompositionLocalProvider
import app.iris.feature.board.BoardLinks
import app.iris.ui.IrisRoot
import app.iris.ui.IrisTheme

// AppCompatActivity (not ComponentActivity) so per-app language from Settings applies on all API levels.
class MainActivity : AppCompatActivity() {
    private val container: AppContainer
        get() = (application as IrisApplication).container

    override fun onCreate(savedInstanceState: Bundle?) {
        // The app is always dark (IrisTheme), so system bar icons must stay light even in system light mode.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        // Not again after a configuration change, nor when reopened from Recents (the old intent is replayed).
        val fromHistory = ((intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
        if (savedInstanceState == null && !fromHistory) handleIntent(intent)
        setContent {
            IrisTheme {
                CompositionLocalProvider(LocalAppContainer provides container) {
                    IrisRoot()
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        when {
            // Some messaging apps share a styled CharSequence (getStringExtra would return null) and add
            // parameters to the MIME type ("text/plain; charset=utf-8").
            intent?.action == Intent.ACTION_SEND && intent.type?.startsWith("text/plain") == true ->
                container.offerSharedText(intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
            // iris:// link (scanned QR, invite link). The URI is DATA only: it is prefilled on the board
            // (status text or invite code) and nothing happens until the user confirms.
            intent?.action == Intent.ACTION_VIEW -> {
                val link = BoardLinks.parse(intent.dataString) ?: return
                container.offerSharedText(BoardLinks.offer(link))
            }
        }
    }
}
