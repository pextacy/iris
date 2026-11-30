package app.iris.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.iris.R
import app.iris.firebase.AiSource

/** Pill badge: outlined, icon + text, so meaning never depends on colour alone. */
@Composable
fun IrisBadge(
    text: String,
    color: Color,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
) {
    Row(
        modifier = modifier
            .border(1.dp, color, RoundedCornerShape(50))
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (icon != null) Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(16.dp))
        Text(text, color = color, style = MaterialTheme.typography.labelMedium)
    }
}

/** "on-device" / "cloud" badge shown next to every AI result. */
@Composable
fun SourceBadge(source: AiSource, modifier: Modifier = Modifier) {
    val colors = LocalIrisStatusColors.current
    val (label, color, icon) = when (source) {
        AiSource.ON_DEVICE -> Triple(stringResource(R.string.badge_on_device), colors.onDevice, Icons.Filled.PhoneAndroid)
        AiSource.CLOUD -> Triple(stringResource(R.string.badge_cloud), colors.cloud, Icons.Filled.Cloud)
        AiSource.UNKNOWN -> Triple(stringResource(R.string.badge_unknown_source), colors.unknown, Icons.Filled.Info)
    }
    val description = stringResource(R.string.badge_source_cd, label)
    IrisBadge(
        text = label,
        color = color,
        icon = icon,
        modifier = modifier.semantics { contentDescription = description },
    )
}
