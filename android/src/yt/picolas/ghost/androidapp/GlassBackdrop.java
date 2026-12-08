package yt.picolas.ghost.androidapp;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RenderEffect;
import android.graphics.Shader;
import android.os.Build;
import android.view.View;

final class GlassBackdrop extends View {
    private final Paint light = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RadialGradient[] reflections = new RadialGradient[3];

    GlassBackdrop(Context context) {
        super(context);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        if (Build.VERSION.SDK_INT >= 31) {
            float radius = 24 * getResources().getDisplayMetrics().density;
            setRenderEffect(RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP));
        }
    }

    @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        if (width == 0 || height == 0) return;
        reflections[0] = halo(width * .88f, height * .23f, width * .7f, 0xff777777);
        reflections[1] = halo(width * .08f, height * .55f, width * .65f, 0xff414141);
        reflections[2] = halo(width, height * .96f, width * .94f, 0xff373737);
    }

    private RadialGradient halo(float x, float y, float size, int color) {
        return new RadialGradient(x, y, size, color, Color.TRANSPARENT, Shader.TileMode.CLAMP);
    }

    @Override protected void onDraw(Canvas canvas) {
        canvas.drawColor(0xff090909);
        for (RadialGradient reflection : reflections) {
            if (reflection == null) continue;
            light.setShader(reflection);
            canvas.drawRect(0, 0, getWidth(), getHeight(), light);
        }
    }
}
