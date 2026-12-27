//! Библиотека FFmpeg внутри пакета av требует рядом x264 и x265, иначе не загружается. Это кодировщики видео под GPL.
//! Программа видео не записывает, поэтому вместо них едет эта пустышка: те же имена, а на любую просьбу ответ «не умею».
//! Подменяет их skala-server.spec. Список имён сверяет desktop/check_server.py.
#![allow(non_upper_case_globals)]

macro_rules! nothing {
    ($($name:ident)*) => {$(
        #[unsafe(no_mangle)]
        pub extern "C" fn $name() -> usize { 0 }
    )*};
}

nothing! {
    x264_encoder_close x264_encoder_delayed_frames x264_encoder_encode x264_encoder_headers x264_encoder_maximum_delayed_frames
    x264_encoder_open_165 x264_encoder_reconfig x264_param_apply_fastfirstpass x264_param_apply_profile x264_param_cleanup
    x264_param_default x264_param_default_preset x264_param_parse x264_picture_init
    x265_api_get_217
}

/// Таблица уровней x264: пустая, с нулём в начале она означает «уровней нет».
#[unsafe(no_mangle)]
pub static x264_levels: [u64; 16] = [0; 16];
