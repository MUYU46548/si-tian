extends Node3D

var flying := false
var fly_speed := 12.0
var looking := false
var previous_mouse_mode := Input.MOUSE_MODE_VISIBLE
@onready var camera: Camera3D = $Camera

func _process(delta: float):
    if not flying: return
    var right := float(Input.is_key_pressed(KEY_D))-float(Input.is_key_pressed(KEY_A))
    var forward := float(Input.is_key_pressed(KEY_W))-float(Input.is_key_pressed(KEY_S))
    var up := float(Input.is_key_pressed(KEY_E))-float(Input.is_key_pressed(KEY_Q))
    var direction := camera.basis.x*right-camera.basis.z*forward+Vector3.UP*up
    var boost := 3.0 if Input.is_key_pressed(KEY_SHIFT) else 1.0
    camera.position += direction.normalized()*fly_speed*boost*delta

func release_look():
    if not looking: return
    looking = false
    Input.mouse_mode = previous_mouse_mode

func _notification(what: int):
    if what == NOTIFICATION_WM_WINDOW_FOCUS_OUT or what == NOTIFICATION_EXIT_TREE:
        release_look()

func fly_input(event: InputEvent):
    if event is InputEventMouseButton:
        if event.button_index==MOUSE_BUTTON_RIGHT:
            if not event.pressed: release_look()
            elif not looking:
                looking = true
                previous_mouse_mode = Input.mouse_mode
                Input.mouse_mode = Input.MOUSE_MODE_CAPTURED
        elif event.pressed and event.button_index in [MOUSE_BUTTON_WHEEL_UP,MOUSE_BUTTON_WHEEL_DOWN]:
            var factor := 1.25 if event.button_index==MOUSE_BUTTON_WHEEL_UP else 0.8
            fly_speed = clampf(fly_speed*factor,1.0,96.0)
            help_text()
    elif event is InputEventMouseMotion:
        if looking:
            var angles := camera.rotation
            angles.y -= event.relative.x*0.004
            angles.x = clampf(angles.x-event.relative.y*0.004,-1.55,1.55)
            camera.rotation = angles
        elif event.button_mask & MOUSE_BUTTON_MASK_MIDDLE:
            var pan := Vector3(-event.relative.x,event.relative.y,0)
            camera.position += camera.basis*pan*fly_speed*0.002

func help_text():
    pass
