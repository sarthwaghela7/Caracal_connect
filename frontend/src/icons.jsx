/**
 * App icon set: Google Material Symbols (Rounded), the family Google Meet uses.
 * Components keep the names the app already uses. `size` sets pixels;
 * `weight="fill"` (or a filled default) renders the solid variant.
 */
const make = (glyph, filled = false) => {
  const C = ({ size = 20, weight, strokeWidth, className = '', style, ...rest }) => {
    const fill = weight ? weight === 'fill' : filled
    return (
      <span aria-hidden="true" {...rest} className={`msym ${className}`}
        style={{ fontSize: size, width: size, height: size, fontVariationSettings: `'FILL' ${fill ? 1 : 0}, 'wght' ${weight === 'bold' ? 500 : 400}, 'GRAD' 0, 'opsz' ${Math.min(48, Math.max(20, size))}`, ...style }}>
        {glyph}
      </span>
    )
  }
  C.displayName = glyph
  return C
}

export const ArrowDown = make('arrow_downward')
export const ArrowLeft = make('arrow_back')
export const ArrowRight = make('arrow_forward')
export const CalendarPlus = make('calendar_add_on')
export const Check = make('check')
export const CheckCheck = make('done_all')
export const ChevronDown = make('keyboard_arrow_down')
export const ChevronRight = make('chevron_right')
export const ChevronUp = make('keyboard_arrow_up')
export const ChevronLeft = make('chevron_left')
export const Copy = make('content_copy')
export const Download = make('download')
export const Expand = make('open_in_full')
export const FileText = make('description')
export const Hand = make('back_hand')
export const Image = make('image')
export const Info = make('info')
export const Keyboard = make('keyboard')
export const LayoutGrid = make('grid_view')
export const LayoutPanelLeft = make('view_sidebar')
export const Link2 = make('link')
export const LogOut = make('logout')
export const Maximize = make('fullscreen')
export const Maximize2 = make('open_in_full')
export const MessageSquare = make('chat')
export const Mic = make('mic', true)
export const MicOff = make('mic_off', true)
export const MonitorUp = make('present_to_all')
export const MoreVertical = make('more_vert')
export const Paperclip = make('attach_file')
export const Pencil = make('edit')
export const Phone = make('call', true)
export const PhoneOff = make('call_end', true)
export const Pin = make('keep', true)
export const PinOff = make('keep_off')
export const Search = make('search')
export const Send = make('send', true)
export const SendHorizontal = make('send', true)
export const Settings = make('settings')
export const Sparkles = make('auto_awesome')
export const Speaker = make('volume_up')
export const UploadCloud = make('cloud_upload')
export const UserCheck = make('how_to_reg')
export const UserPlus = make('person_add')
export const UserX = make('person_remove')
export const Users = make('group')
export const Video = make('videocam', true)
export const VideoOff = make('videocam_off', true)
export const WifiOff = make('wifi_off')
export const X = make('close')
export const Calendar = make('calendar_today')
export const CalendarDots = make('calendar_month')
export const Plus = make('add')
export const Clock = make('schedule')
export const Trash = make('delete')
export const Lightning = make('bolt', true)
export const NewVideo = make('video_call')
export const OpenInNew = make('open_in_new')
export const Archive = make('folder_zip')
export const Audio = make('audio_file')
export const Movie = make('movie')
export const Pdf = make('picture_as_pdf')
export const Table = make('table_chart')
export const Slides = make('slideshow')
export const Code = make('code')
export const Star = make('star')
export const SmilePlus = make('add_reaction')
export const Photos = make('photo_library')
export const Reply = make('reply')
export const Mood = make('mood')
export const Block = make('block')
