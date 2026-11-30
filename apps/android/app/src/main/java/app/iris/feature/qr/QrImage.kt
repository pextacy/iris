package app.iris.feature.qr

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics

/** Light modules around the symbol, as the standard requires for reliable scanning. */
const val QR_QUIET_ZONE = 4

/**
 * Draws [code] as black modules on white with a 4-module quiet zone. The colours are fixed (not themed):
 * scanners expect dark-on-light, also in dark mode.
 */
@Composable
fun QrImage(code: QrCode, contentDescription: String, modifier: Modifier = Modifier) {
    val dark = remember(code) {
        buildList {
            for (y in 0 until code.size) for (x in 0 until code.size) if (code[x, y]) add(x to y)
        }
    }
    Canvas(
        modifier
            .aspectRatio(1f)
            .semantics {
                this.contentDescription = contentDescription
                role = Role.Image
            },
    ) {
        val cells = code.size + QR_QUIET_ZONE * 2
        val cell = size.minDimension / cells
        drawRect(Color.White, size = Size(cell * cells, cell * cells))
        // Slight overlap avoids hairline gaps between neighbouring modules on fractional pixel sizes.
        val module = Size(cell + 0.5f, cell + 0.5f)
        for ((x, y) in dark) {
            drawRect(Color.Black, topLeft = Offset((x + QR_QUIET_ZONE) * cell, (y + QR_QUIET_ZONE) * cell), size = module)
        }
    }
}
