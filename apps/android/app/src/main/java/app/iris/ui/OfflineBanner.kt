package app.iris.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.iris.LocalAppContainer
import app.iris.R

/**
 * Calm notice that the app is working offline. Offline is normal for Iris, so the copy reassures rather than
 * warns. When Firebase is not configured in this build it says "cloud unavailable" instead.
 */
@Composable
fun OfflineBanner(modifier: Modifier = Modifier) {
    val container = LocalAppContainer.current
    val online by container.connectivity.online.collectAsStateWithLifecycle()
    val message = when {
        !container.firebaseAvailable -> stringResource(R.string.banner_cloud_unavailable)
        !online -> stringResource(R.string.banner_offline)
        else -> null
    }
    AnimatedVisibility(visible = message != null, modifier = modifier) {
        val color = LocalIrisStatusColors.current.offline
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                .padding(horizontal = 16.dp, vertical = 8.dp)
                .semantics { liveRegion = LiveRegionMode.Polite },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(Icons.Filled.CloudOff, contentDescription = null, tint = color, modifier = Modifier.size(18.dp))
            Text(
                text = message.orEmpty(),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}

