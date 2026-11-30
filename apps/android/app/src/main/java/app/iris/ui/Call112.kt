package app.iris.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.iris.R

const val EMERGENCY_NUMBER = "112"

/** Opens the phone dialer with 112 filled in. Dial, not call: the user presses call. No permission needed. */
fun openDialer112(context: Context): Boolean = try {
    context.startActivity(
        Intent(Intent.ACTION_DIAL, Uri.parse("tel:$EMERGENCY_NUMBER")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    )
    true
} catch (_: ActivityNotFoundException) {
    false
}

/** Always-visible "Call 112" button. [compact] shows only "112" for the top bar. */
@Composable
fun Call112Button(modifier: Modifier = Modifier, compact: Boolean = false) {
    val context = LocalContext.current
    val label = stringResource(R.string.call_112)
    Button(
        onClick = { openDialer112(context) },
        modifier = modifier.heightIn(min = 48.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = MaterialTheme.colorScheme.error,
            contentColor = MaterialTheme.colorScheme.onError,
        ),
    ) {
        Icon(
            Icons.Filled.Call,
            contentDescription = null,
            modifier = Modifier.size(18.dp),
        )
        Spacer(Modifier.width(8.dp))
        // Compact shows "112" but TalkBack reads the full "Call 112" label once.
        Text(
            if (compact) EMERGENCY_NUMBER else label,
            modifier = if (compact) Modifier.semantics { contentDescription = label } else Modifier,
        )
    }
}
